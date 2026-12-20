// The schemas of a setup's files: agents, traits, templates, workflows, automations and targets.

import * as v from "valibot";

/** An id: lower case, digits, `-` and `_`, starting with a letter or digit. */
const Id = v.pipe(
  v.string(),
  v.regex(/^[a-z0-9][a-z0-9_-]*$/, "must be lower case letters, digits, - and _"),
);
const Text = v.pipe(v.string(), v.minLength(1, "must not be empty"));
const Scalar = v.union(
  [v.string(), v.number(), v.boolean()],
  "must be text, a number or a boolean",
);

export type Scalar = string | number | boolean;

/** Code points, as the platforms count them, not UTF-16 units. */
const length = (text: string): number => Array.from(text).length;

export const MAX_DESCRIPTION = 255;

/** A reference to an opt-in trait, with the values of its params. */
const TraitObjectSchema = v.strictObject({
  id: Id,
  params: v.optional(v.record(v.string(), Scalar), {}),
});

/** A trait in a target's `agents[].traits`: its id, or `{ id, params }`. */
const TraitRefSchema = v.union([Id, TraitObjectSchema], "must be a trait id, or { id, params }");

/** A fragment of a slot: a string is always text, and an object is always a reference. */
const FragmentSchema = v.union([v.string(), TraitObjectSchema], "must be text, or { id, params }");

/**
 * A slot's value: one text fragment, or a list of fragments rendered in order. It picks its schema
 * by the input's type, so a bad fragment is reported at its own index, not at the slot.
 */
const SlotSchema = v.lazy((input) =>
  Array.isArray(input)
    ? v.array(FragmentSchema)
    : v.string("must be text, or a list of text and { id, params }"),
);

/** A field `slots` replaced in 10xagents 1.0.0, which fails with `message` when it's present. */
const removed = (message: string) =>
  v.optional(v.custom<never>(() => false, `is replaced by slots in 10xagents 1.0.0: ${message}`));

/**
 * An agent's model, in its own file or in a target's entry for it. It has no `thinking` where the
 * platform has no thinking level to set.
 */
const ModelSchema = v.strictObject({ id: Text, thinking: v.optional(Text) });

export const AgentSchema = v.strictObject({
  id: Id,
  name: Text,
  description: v.pipe(
    v.string(),
    v.check(
      (text) => length(text) <= MAX_DESCRIPTION,
      (issue) => `must be at most ${MAX_DESCRIPTION} characters (it has ${length(issue.input)})`,
    ),
  ),
  template: v.optional(Id),
  model: ModelSchema,
  concurrency: v.pipe(
    v.number(),
    v.integer("must be a whole number"),
    v.minValue(1, "must be 1 or more"),
  ),
  skills: v.optional(v.array(Text), []),
  squad: v.optional(v.strictObject({ role: v.optional(Text) })),
  slots: v.optional(v.record(Id, SlotSchema, "must be slots by id, like { role: <text> }"), {}),
  sections: removed("move each section's text to slots.<id>"),
  traits: removed("list each trait as { id: <id> } in the slot it fills"),
});
export type Agent = Omit<v.InferOutput<typeof AgentSchema>, "sections" | "traits">;
export type TraitRef = v.InferOutput<typeof TraitRefSchema>;
export type SlotFragment = v.InferOutput<typeof FragmentSchema>;

const ParamType = v.picklist(["string", "number", "boolean"], "must be string, number or boolean");
const ParamSchema = v.union(
  [ParamType, v.strictObject({ type: ParamType, default: v.optional(Scalar) })],
  "must be a type (string, number or boolean), or { type, default }",
);
export type ParamDecl = v.InferOutput<typeof ParamSchema>;

/** An opt-in trait's frontmatter. */
export const TraitSchema = v.strictObject({
  section: Id,
  params: v.optional(v.record(Id, ParamSchema), {}),
});

/** A template's frontmatter. The keys of `slots` are the slot ids. */
export const TemplateSchema = v.strictObject({
  slots: v.record(
    Id,
    v.strictObject({ heading: v.optional(Text), required: v.optional(v.boolean(), false) }),
  ),
});
export type TemplateMeta = v.InferOutput<typeof TemplateSchema>;

const Handoff = v.pipe(
  v.string(),
  v.regex(/^(agent:[a-z0-9][a-z0-9_-]*|owner|none)$/, "must be agent:<id>, owner or none"),
);

export const ColumnSchema = v.strictObject({
  key: Id,
  name: v.optional(Text),
  category: v.optional(Text),
  handoff: Handoff,
  next: v.optional(Id),
  back: v.optional(Id),
  builders: v.optional(v.array(Id)),
});
export type Column = v.InferOutput<typeof ColumnSchema>;

export const WorkflowSchema = v.strictObject({
  id: Id,
  entry: Id,
  /**
   * The text a connector that merges workflows puts before this workflow's column names, in
   * place of its id. A connector that keeps workflows apart ignores it.
   */
  prefix: v.optional(
    v.pipe(
      Text,
      v.check((text) => text.trim() === text, "must not start or end with a space"),
    ),
  ),
  columns: v.pipe(v.array(ColumnSchema), v.minLength(1, "must list at least one column")),
});
export type Workflow = v.InferOutput<typeof WorkflowSchema>;

const OverrideSchema = v.union(
  [v.strictObject({ replace: Text }), v.strictObject({ append: Text })],
  "must be { replace: <file> } or { append: <file> }",
);
export type Override = v.InferOutput<typeof OverrideSchema>;

const TARGET_AGENT_SHAPE = "must be an agent id, or { id } with traits, runtime or model";

/**
 * An agent a target lists: its id, or `{ id }` with any of `traits` to add opt-in traits in this
 * target, `runtime` to name where the agent runs there, and `model` to replace the agent's model
 * in this target only. `traits` is `[]` without it.
 */
const TargetAgentSchema = v.union(
  [
    Id,
    v.pipe(
      v.strictObject({
        id: Id,
        traits: v.optional(v.array(TraitRefSchema)),
        runtime: v.optional(Text),
        model: v.optional(ModelSchema),
      }),
      v.check(
        (entry) =>
          entry.traits !== undefined || entry.runtime !== undefined || entry.model !== undefined,
        TARGET_AGENT_SHAPE,
      ),
      v.transform((entry) => ({ ...entry, traits: entry.traits ?? [] })),
    ),
  ],
  TARGET_AGENT_SHAPE,
);
export type TargetAgent = v.InferOutput<typeof TargetAgentSchema>;

/** A squad member: its agent id, or `{ id, role }` to give it a role in this squad. */
const SquadMemberSchema = v.union(
  [Id, v.strictObject({ id: Id, role: Text })],
  "must be an agent id, or { id, role }",
);

/** One squad of a target's `squads`, by its id. */
const SquadSchema = v.strictObject({
  name: Text,
  leader: Id,
  members: v.optional(v.array(SquadMemberSchema), []),
  instructions: v.optional(Text),
});

/** An IANA time zone's shape: no offsets like `+02:00`, which `Intl` takes and Multica doesn't. */
const TIME_ZONE = /^[A-Za-z][\w+-]*(\/[\w+-]+)*$/;

/**
 * Whether `zone` is an IANA time zone `Intl` knows, like `UTC` or `Europe/Bucharest`, spelled as
 * the database spells it: `Intl` ignores case, and Multica's server doesn't.
 */
const isTimeZone = (zone: string): boolean => {
  if (!TIME_ZONE.test(zone)) return false;
  try {
    const known = new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone;
    return known === zone || known.toLowerCase() !== zone.toLowerCase();
  } catch {
    return false;
  }
};

/** A cron expression's fields: minute, hour, day of month, month and day of week. */
const CRON_FIELDS = 5;
/** Fields of digits, names, `*`, ranges, steps and lists, with one space between them. */
const CRON = /^[\w*/,?#-]+( [\w*/,?#-]+)*$/;

/** One schedule of an automation. Its cron comes out with single spaces between its fields. */
const ScheduleSchema = v.strictObject({
  cron: v.pipe(
    v.string('must be text, like "0 18 * * *"'),
    v.transform((cron) => cron.trim().split(/\s+/).join(" ")),
    v.check(
      (cron) => cron.split(" ").length === CRON_FIELDS && CRON.test(cron),
      "must be five fields: minute, hour, day of month, month and day of week",
    ),
  ),
  timezone: v.optional(
    v.pipe(v.string(), v.check(isTimeZone, "must be a time zone, like UTC or Europe/Bucharest")),
    "UTC",
  ),
});

const SchedulesSchema = v.pipe(
  v.array(ScheduleSchema),
  v.minLength(1, "must list at least one schedule"),
);

/** The modes an automation runs in: it opens an issue for each run, or only runs. */
const AUTOMATION_MODES = ["create_issue", "run_only"] as const;

/** An automation's frontmatter. Its body is the prompt. */
export const AutomationSchema = v.strictObject({
  title: Text,
  agent: v.optional(Id),
  squad: v.optional(Id),
  mode: v.picklist(AUTOMATION_MODES, "must be create_issue or run_only"),
  issue_title: v.optional(Text),
  schedules: SchedulesSchema,
});
export type Automation = v.InferOutput<typeof AutomationSchema>;

/**
 * An automation a target lists: its id, or `{ id, schedules }` to replace its schedules in this
 * target only. It picks its schema by the input's type, so a bad schedule is reported at its field.
 */
const TargetAutomationSchema = v.lazy((input) =>
  typeof input === "string"
    ? Id
    : v.strictObject(
        { id: Id, schedules: SchedulesSchema },
        "must be an automation id, or { id, schedules }",
      ),
);
export type TargetAutomation = v.InferOutput<typeof TargetAutomationSchema>;

export const TargetSchema = v.strictObject({
  id: Id,
  workspace: v.optional(Text),
  connector: Id,
  template: v.optional(Id),
  workflows: v.optional(v.array(Id), []),
  agents: v.array(TargetAgentSchema),
  vars: v.optional(
    v.record(v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]+$/, "must be a plain name")), Scalar),
    {},
  ),
  squad: v.optional(v.strictObject({ name: Text, leader: Id, instructions: v.optional(Text) })),
  squads: v.optional(
    v.pipe(
      // A YAML list would pass as a record keyed by index, so `squads` refuses one first.
      v.custom<unknown>(
        (input) => !Array.isArray(input),
        "must be squads by id, like { product: { name, leader } }",
      ),
      v.record(Id, SquadSchema),
    ),
    {},
  ),
  overrides: v.optional(v.record(v.string(), OverrideSchema), {}),
  automations: v.optional(v.array(TargetAutomationSchema), []),
});
export type Target = v.InferOutput<typeof TargetSchema>;

/** The only fields of a target that `bench` reads. It ignores the rest. */
export const BenchTargetSchema = v.object({
  id: Id,
  workspace: v.optional(Text),
  connector: Id,
});

/** A schema error, as a field path and a message. */
export interface SchemaIssue {
  field: string;
  message: string;
}

const fieldOf = (path: readonly { key: unknown }[] = []): string => {
  let field = "";
  for (const item of path) {
    const key: unknown = item.key;
    field += typeof key === "number" ? `[${key}]` : `${field ? "." : ""}${String(key)}`;
  }
  return field || "(root)";
};

const messageOf = (issue: v.BaseIssue<unknown>): string => {
  // A strict object reports an unknown key as "Expected never".
  if (issue.expected === "never") return "is not a known field";
  if (issue.input === undefined) return "is required";
  return issue.message;
};

/** Parses `input`, and turns valibot's issues into one entry per field. */
export const check = <S extends v.GenericSchema>(
  schema: S,
  input: unknown,
): { output?: v.InferOutput<S>; issues: SchemaIssue[] } => {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { issues: [{ field: "(root)", message: "must be a mapping of fields" }] };
  }
  const result = v.safeParse(schema, input);
  if (result.success) return { output: result.output, issues: [] };
  return {
    issues: result.issues.flatMap((issue) => {
      // A target's agent entry reports any other problem as its one shape message, but a bad trait
      // in its `traits` at that trait's own field.
      const traits = issue.issues?.filter((inner) => inner.path?.[0]?.key === "traits") ?? [];
      return (traits.length > 0 ? traits : [issue]).map((inner) => ({
        field: fieldOf([...(issue.path ?? []), ...(inner === issue ? [] : (inner.path ?? []))]),
        message: messageOf(inner),
      }));
    }),
  };
};
