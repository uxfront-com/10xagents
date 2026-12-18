import { join } from "node:path";

import { describe, expect, expectTypeOf, it } from "vitest";

import { Diagnostics, formatDiagnostic } from "../src/diagnostics.ts";
import { loadSetup } from "../src/loader.ts";
import type { TargetAgent, TraitRef } from "../src/schema.ts";
import { validateSetup } from "../src/validate.ts";
import { baseSetup, errorsOf, FIXTURES, run, writeSetup } from "./helpers.ts";

const validate = (dir: string): string[] => {
  const diagnostics = new Diagnostics();
  validateSetup(loadSetup(dir, diagnostics), diagnostics);
  return diagnostics.list.map((diagnostic) => formatDiagnostic(diagnostic, dir));
};

const withAgent = (yaml: string, extra: Record<string, string> = {}) => ({
  ...baseSetup(),
  "agents/alpha.yaml": yaml,
  ...extra,
});

const agent = (lines: string[]): string =>
  [
    "id: alpha",
    "name: Alpha",
    "description: An agent for tests.",
    "model: { id: test-model, thinking: low }",
    "concurrency: 1",
    ...lines,
    "",
  ].join("\n");

/** The base setup, with `prefix` on its workflow. */
const withPrefix = (prefix: string) => ({
  ...baseSetup(),
  "workflows/flow/workflow.yaml":
    baseSetup()["workflows/flow/workflow.yaml"]?.replace(
      "entry: todo",
      `entry: todo\nprefix: "${prefix}"`,
    ) ?? null,
});

const okSections = ["slots:", "  role: You're Alpha.", "  handback: The result."];

/** The base setup, with Alpha's description set to `text`. */
const withDescription = (text: string) =>
  withAgent(
    agent(okSections).replace("description: An agent for tests.", `description: "${text}"`),
  );

/** The base setup, with the target's `agents` set to `agents`. */
const withTargetAgents = (agents: string, extra: Record<string, string> = {}) => ({
  ...baseSetup(),
  "targets/t/target.yaml": `id: t\nconnector: fake\nworkflows: [flow]\nagents: ${agents}\n`,
  ...extra,
});
const calmTone = { "traits/tone.md": "---\nsection: role\n---\nCalm.\n" };

/** The base setup, with the target's `squads` set to `lines`, and anything in `extra`. */
const withSquads = (lines: string[], extra: string[] = []) =>
  withTargetAgents("[alpha, beta]", {
    "targets/t/target.yaml": [
      "id: t",
      "connector: fake",
      "workflows: [flow]",
      "agents: [alpha, beta]",
      ...extra,
      "squads:",
      ...lines,
      "",
    ].join("\n"),
  });

describe("validate", () => {
  it("passes the ok fixture", () => {
    expect(validate(join(FIXTURES, "ok"))).toEqual([]);
  });

  it("passes the base setup", () => {
    expect(run(writeSetup(baseSetup())).errors).toEqual([]);
  });

  it("reports each broken fixture once, naming its file and field", () => {
    expect(validate(join(FIXTURES, "broken")).toSorted()).toEqual(
      [
        "agents/empty-required.yaml: slots.handback: is empty, and template default requires it",
        "agents/long-description.yaml: description: must be at most 255 characters (it has 256)",
        "agents/missing-template.yaml: template: no template missing in targets/broken/templates/, templates/ or the built-ins",
        "agents/missing-trait.yaml: slots.how-you-work[0]: no trait nope in targets/broken/traits/ or traits/",
        "agents/undefined-var.yaml: slots.role: {{vars.nobody}} is not defined by target broken",
        "agents/unknown-column.yaml: slots.role: {{workflows.flow.columns.nowhere}} names a column workflow flow doesn't have",
        "agents/unknown-param.yaml: slots.how-you-work[0].params.loudness: trait tone has no param loudness",
        "agents/unknown-workflow.yaml: slots.role: {{workflows.nowhere.entry}} names a workflow target broken doesn't use",
        "agents/removed-fields.yaml: sections: is replaced by slots in 10xagents 1.0.0: move each section's text to slots.<id>",
        "agents/removed-fields.yaml: traits: is replaced by slots in 10xagents 1.0.0: list each trait as { id: <id> } in the slot it fills",
        "targets/broken/target.yaml: agents[6].traits[0]: trait aside fills slot aside, which template default doesn't have",
        "targets/broken/target.yaml: squad.leader: ghost is not one of the target's agents",
        "workflows/flow/workflow.yaml: columns[1]: column review has no way out: it hands off to an agent, so it needs next",
        "workflows/flow/workflow.yaml: columns[3].key: done is a duplicate key (columns[2] has it too)",
      ].toSorted(),
    );
  });

  describe("traits, params and vars", () => {
    it("reports a missing trait", () => {
      expect(errorsOf(withAgent(agent([...okSections, "  boundaries: [{ id: nope }]"])))).toEqual([
        "agents/alpha.yaml: slots.boundaries[0]: no trait nope in targets/t/traits/ or traits/",
      ]);
    });

    it("reports an unknown param", () => {
      const files = withAgent(
        agent([...okSections, "  boundaries: [{ id: tone, params: { volume: 3 } }]"]),
        { "traits/tone.md": "---\nsection: role\n---\nCalm.\n" },
      );
      expect(errorsOf(files)).toEqual([
        "agents/alpha.yaml: slots.boundaries[0].params.volume: trait tone has no param volume",
      ]);
    });

    it("reports a param of the wrong type, and a missing one", () => {
      const tone = "---\nsection: role\nparams: { voice: string, level: number }\n---\nCalm.\n";
      const files = withAgent(
        agent([...okSections, "  boundaries: [{ id: tone, params: { voice: 3 } }]"]),
        { "traits/tone.md": tone },
      );
      expect(errorsOf(files)).toEqual([
        "agents/alpha.yaml: slots.boundaries[0].params.voice: must be a string",
        "agents/alpha.yaml: slots.boundaries[0].params: trait tone needs param level",
      ]);
    });

    it("reports a param used in a trait but never declared", () => {
      const files = withAgent(agent([...okSections, "  boundaries: [{ id: tone }]"]), {
        "traits/tone.md": "---\nsection: role\n---\nBe {{params.mood}}.\n",
      });
      expect(errorsOf(files)).toEqual([
        "traits/tone.md: body: {{params.mood}} is not a param of trait tone",
      ]);
    });

    it("reports an undefined var, wherever it is", () => {
      expect(
        errorsOf({
          ...baseSetup(),
          "workflows/flow/steps/todo.md": "Ask {{vars.lead}}.\n",
          "traits/global/01-who.md": "{{vars.who}} owns it.\n",
          "squad.md": "{{vars.team}}\n",
          "targets/t/target.yaml":
            "id: t\nconnector: fake\nworkflows: [flow]\nagents: [alpha, beta]\nsquad: { name: S, leader: alpha }\n",
        }).toSorted(),
      ).toEqual(
        [
          "squad.md: body: {{vars.team}} is not defined by target t",
          "traits/global/01-who.md: body: {{vars.who}} is not defined by target t",
          "workflows/flow/steps/todo.md: body: {{vars.lead}} is not defined by target t",
        ].toSorted(),
      );
    });

    it("reports params and agent fields where they don't apply", () => {
      expect(
        errorsOf({
          ...baseSetup(),
          "workflows/flow/steps/todo.md": "{{agent.name}} {{params.x}} {{slot:role}} {{global}}\n",
        }),
      ).toEqual([
        "workflows/flow/steps/todo.md: body: {{agent.name}} only works in an agent's slots, traits and template",
        "workflows/flow/steps/todo.md: body: {{params.x}} only works in an opt-in trait",
        "workflows/flow/steps/todo.md: body: {{slot:role}} only works in a template",
        "workflows/flow/steps/todo.md: body: {{global}} only works in a template",
      ]);
    });

    it("reports unknown references and agent fields that aren't text", () => {
      expect(
        errorsOf(
          withAgent(
            agent([
              "slots:",
              "  role: '{{env.HOME}} {{agent.skills}} {{agent.nope}}'",
              "  handback: Done.",
            ]),
          ),
        ),
      ).toEqual([
        "agents/alpha.yaml: slots.role: {{env.HOME}} is not a known reference (vars, agent, params or workflows)",
        "agents/alpha.yaml: slots.role: {{agent.skills}} is not a text field of the agent",
        "agents/alpha.yaml: slots.role: {{agent.nope}} is not a text field of the agent",
      ]);
    });
  });

  describe("workflows", () => {
    it("takes a workflow's prefix, and refuses an empty one or one with surrounding spaces", () => {
      expect(run(writeSetup(withPrefix("In Parts /"))).errors).toEqual([]);
      expect(errorsOf(withPrefix(""))).toEqual([
        "workflows/flow/workflow.yaml: prefix: must not be empty",
      ]);
      expect(errorsOf(withPrefix(" In Parts"))).toEqual([
        "workflows/flow/workflow.yaml: prefix: must not start or end with a space",
      ]);
      expect(errorsOf(withPrefix("In Parts "))).toEqual([
        "workflows/flow/workflow.yaml: prefix: must not start or end with a space",
      ]);
    });

    it("reports an unknown workflow and an unknown column", () => {
      expect(
        errorsOf(
          withAgent(
            agent([
              "slots:",
              "  role: '{{workflows.other.entry}}'",
              "  handback: '{{workflows.flow.columns.nope}} {{workflows.flow.name}}'",
            ]),
          ),
        ),
      ).toEqual([
        "agents/alpha.yaml: slots.role: {{workflows.other.entry}} names a workflow target t doesn't use",
        "agents/alpha.yaml: slots.handback: {{workflows.flow.columns.nope}} names a column workflow flow doesn't have",
        "agents/alpha.yaml: slots.handback: {{workflows.flow.name}} must be workflows.<id>.entry or workflows.<id>.columns.<key>",
      ]);
    });

    it("reports a target that lists an unknown workflow or agent", () => {
      expect(
        errorsOf({
          ...baseSetup(),
          "targets/t/target.yaml":
            "id: t\nconnector: fake\nworkflows: [flow, other]\nagents: [alpha, beta, gamma, alpha]\n",
        }),
      ).toEqual([
        "targets/t/target.yaml: agents[2]: no agent gamma in agents/",
        "targets/t/target.yaml: agents[3]: lists alpha twice",
        "targets/t/target.yaml: workflows[1]: no workflow other in workflows/",
      ]);
    });

    it("reports a column with no way out, and duplicate keys", () => {
      expect(
        errorsOf({
          ...baseSetup(),
          "workflows/flow/workflow.yaml": [
            "id: flow",
            "entry: todo",
            "columns:",
            '  - { key: todo, handoff: "agent:alpha" }',
            '  - { key: review, handoff: "agent:beta", next: review }',
            "  - { key: done, handoff: none }",
            "  - { key: done, handoff: owner }",
          ].join("\n"),
        }),
      ).toEqual([
        "workflows/flow/workflow.yaml: columns[3].key: done is a duplicate key (columns[2] has it too)",
        "workflows/flow/workflow.yaml: columns[0]: column todo has no way out: it hands off to an agent, so it needs next",
        "workflows/flow/workflow.yaml: columns[1].next: moves the column to itself",
      ]);
    });

    it("reports bad moves, handlers, builders, entries and steps", () => {
      expect(
        errorsOf({
          ...baseSetup(),
          "workflows/flow/workflow.yaml": [
            "id: flow",
            "entry: start",
            "columns:",
            '  - { key: todo, handoff: "agent:ghost", next: nowhere, back: done }',
            "  - { key: wip, handoff: none, builders: [alpha, phantom] }",
            "  - { key: done, handoff: none }",
          ].join("\n"),
          "workflows/flow/steps/review.md": "Review.\n",
          "workflows/flow/steps/wip.md": "Build.\n",
        }),
      ).toEqual([
        "workflows/flow/workflow.yaml: entry: start is not a column key",
        "workflows/flow/workflow.yaml: columns[0].next: nowhere is not a column key",
        "workflows/flow/workflow.yaml: columns[0].handoff: no agent ghost in agents/",
        "workflows/flow/workflow.yaml: columns[1].builders[1]: no agent phantom in agents/",
        "workflows/flow/steps/review.md: (file): review.md is not a column of workflow flow",
        "workflows/flow/steps/wip.md: (file): column wip has no handoff, so it takes no step",
      ]);
    });

    it("needs a step for every agent column", () => {
      expect(errorsOf({ ...baseSetup(), "workflows/flow/steps/review.md": null })).toEqual([
        "workflows/flow/workflow.yaml: columns[1].handoff: hands off to an agent, so it needs steps/review.md",
      ]);
    });

    it("reports a column whose agent the target leaves out", () => {
      expect(
        errorsOf({
          ...baseSetup(),
          "targets/t/target.yaml": "id: t\nconnector: fake\nworkflows: [flow]\nagents: [alpha]\n",
        }),
      ).toEqual([
        "targets/t/target.yaml: workflows[0]: column review of workflow flow names agent beta, which agents doesn't list",
      ]);
    });
  });

  describe("templates and slots", () => {
    it("reports a target's trait whose slot the agent's template doesn't have", () => {
      const files = withTargetAgents("[alpha, { id: beta, traits: [aside] }]", {
        "traits/aside.md": "---\nsection: aside\n---\nAn aside.\n",
      });
      expect(errorsOf(files)).toEqual([
        "targets/t/target.yaml: agents[1].traits[0]: trait aside fills slot aside, which template default doesn't have",
      ]);
    });

    it("reports a slot the template doesn't have", () => {
      expect(errorsOf(withAgent(agent([...okSections, "  extra: More."])))).toEqual([
        "agents/alpha.yaml: slots.extra: template default has no slot extra",
      ]);
    });

    it("reports an empty required slot", () => {
      expect(
        errorsOf(withAgent(agent(["slots:", "  role: You're Alpha.", "  handback: '  '"]))),
      ).toEqual(["agents/alpha.yaml: slots.handback: is empty, and template default requires it"]);
    });

    it("reports template: missing, on the agent or on the target", () => {
      expect(errorsOf(withAgent(agent(["template: missing", ...okSections])))).toEqual([
        "agents/alpha.yaml: template: no template missing in targets/t/templates/, templates/ or the built-ins",
      ]);
      expect(
        errorsOf({
          ...baseSetup(),
          "targets/t/target.yaml":
            "id: t\nconnector: fake\ntemplate: gone\nworkflows: [flow]\nagents: [alpha, beta]\n",
        }),
      ).toEqual([
        "targets/t/target.yaml: template: no template gone in targets/t/templates/, templates/ or the built-ins",
      ]);
    });

    it("reports a declared slot the template never places, and an undeclared one", () => {
      expect(
        errorsOf({
          ...baseSetup(),
          "templates/default.md":
            "---\nslots:\n  role: { required: true }\n  handback: {}\n---\n{{slot:role}}\n\n{{slot:other}}\n",
        }),
      ).toEqual([
        "templates/default.md: slots.handback: is never placed: the body has no {{slot:handback}}",
        "templates/default.md: body: {{slot:other}} is not a slot of the template",
      ]);
    });
  });

  describe("a target's traits for an agent", () => {
    it("reports an unknown trait against target.yaml", () => {
      expect(errorsOf(withTargetAgents("[alpha, { id: beta, traits: [nope] }]"))).toEqual([
        "targets/t/target.yaml: agents[1].traits[0]: no trait nope in targets/t/traits/ or traits/",
      ]);
    });

    it("reports a missing required param against target.yaml", () => {
      const files = withTargetAgents("[alpha, { id: beta, traits: [tone] }]", {
        "traits/tone.md": "---\nsection: role\nparams: { level: number }\n---\nCalm.\n",
      });
      expect(errorsOf(files)).toEqual([
        "targets/t/target.yaml: agents[1].traits[0].params: trait tone needs param level",
      ]);
    });

    it("reports an agent listed twice, once as an id and once with traits", () => {
      expect(
        errorsOf(withTargetAgents("[alpha, beta, { id: beta, traits: [tone] }]", calmTone)),
      ).toEqual(["targets/t/target.yaml: agents[2]: lists beta twice"]);
    });

    it("reports a trait the agent already has, or that the entry sets twice", () => {
      const beta = baseSetup()["agents/beta.yaml"]?.replace(
        "slots:",
        "slots:\n  how-you-work: [{ id: tone }]",
      );
      expect(
        errorsOf(
          withTargetAgents("[{ id: alpha, traits: [tone, tone] }, { id: beta, traits: [tone] }]", {
            ...calmTone,
            "agents/beta.yaml": beta ?? "",
          }),
        ),
      ).toEqual([
        "targets/t/target.yaml: agents[0].traits[1]: agent alpha already has trait tone",
        "targets/t/target.yaml: agents[1].traits[0]: agent beta already has trait tone",
      ]);
    });

    it("refuses an entry with an unknown field", () => {
      expect(errorsOf(withTargetAgents("[alpha, { id: beta, traits: [], extra: 1 }]"))).toEqual([
        "targets/t/target.yaml: agents[1]: must be an agent id, or { id } with traits, runtime or model",
      ]);
    });
  });

  describe("a target's model for an agent", () => {
    const entryError =
      "targets/t/target.yaml: agents[1]: must be an agent id, or { id } with traits, runtime or model";

    it("refuses an entry with no traits, runtime or model, or with an unknown field", () => {
      expect(errorsOf(withTargetAgents("[alpha, { id: beta }]"))).toEqual([entryError]);
      expect(
        errorsOf(
          withTargetAgents("[alpha, { id: beta, model: { id: m2, thinking: low }, extra: 1 }]"),
        ),
      ).toEqual([entryError]);
    });

    it("refuses a model without an id, with an empty thinking level, or with an unknown field", () => {
      for (const model of [
        "{ thinking: low }",
        '{ id: m2, thinking: "" }',
        "{ id: m2, thinking: low, extra: 1 }",
      ]) {
        expect(errorsOf(withTargetAgents(`[alpha, { id: beta, model: ${model} }]`))).toEqual([
          entryError,
        ]);
      }
    });

    it("takes a model with no thinking level, in an agent's file and in a target's entry", () => {
      const files = withTargetAgents("[alpha, { id: beta, model: { id: m2 } }]", {
        "agents/alpha.yaml": agent(okSections).replace(
          "model: { id: test-model, thinking: low }",
          "model: { id: test-model }",
        ),
      });
      expect(run(writeSetup(files)).errors).toEqual([]);
    });

    it("takes a model equal to the agent's own", () => {
      const files = withTargetAgents(
        "[alpha, { id: beta, model: { id: test-model, thinking: low } }]",
      );
      expect(run(writeSetup(files)).errors).toEqual([]);
    });

    it("keeps traits on the entry's type, and adds an optional runtime and model", () => {
      type Entry = Exclude<TargetAgent, string>;
      expectTypeOf<Entry["traits"]>().toEqualTypeOf<TraitRef[]>();
      expectTypeOf<Entry["runtime"]>().toEqualTypeOf<string | undefined>();
      expectTypeOf<Entry["model"]>().toEqualTypeOf<
        { id: string; thinking?: string | undefined } | undefined
      >();
    });
  });

  describe("a target's runtime for an agent", () => {
    it("takes a runtime alone, or with traits and a model", () => {
      for (const entry of [
        "{ id: beta, runtime: codex }",
        "{ id: beta, runtime: Codex (studio), model: { id: m2 } }",
        "{ id: beta, traits: [tone], runtime: codex, model: { id: m2, thinking: low } }",
      ]) {
        const files = withTargetAgents(`[alpha, ${entry}]`, calmTone);
        expect(run(writeSetup(files)).errors).toEqual([]);
      }
    });

    it("refuses an empty runtime, and a runtime in an agent's own file", () => {
      expect(errorsOf(withTargetAgents('[alpha, { id: beta, runtime: "" }]'))).toEqual([
        "targets/t/target.yaml: agents[1]: must be an agent id, or { id } with traits, runtime or model",
      ]);
      expect(errorsOf(withAgent(agent(["runtime: codex", ...okSections])))).toEqual([
        "agents/alpha.yaml: runtime: is not a known field",
      ]);
    });
  });

  describe("schemas", () => {
    it("takes a 255-character description and refuses 256, counting code points", () => {
      expect(run(writeSetup(withDescription("é".repeat(255)))).errors).toEqual([]);
      expect(run(writeSetup(withDescription("😀".repeat(255)))).errors).toEqual([]);
      expect(errorsOf(withDescription("x".repeat(256)))).toEqual([
        "agents/alpha.yaml: description: must be at most 255 characters (it has 256)",
      ]);
    });

    it("reports an unknown squad.leader", () => {
      expect(
        errorsOf({
          ...baseSetup(),
          "targets/t/target.yaml":
            "id: t\nconnector: fake\nworkflows: [flow]\nagents: [alpha, beta]\nsquad: { name: S, leader: gamma }\n",
        }),
      ).toEqual(["targets/t/target.yaml: squad.leader: gamma is not one of the target's agents"]);
    });

    it("reports unknown and missing fields, and wrong types", () => {
      const errors = errorsOf(
        withAgent(
          [
            "id: alpha",
            "name: Alpha",
            "concurrency: 0",
            "model: { id: m, thinking: low, speed: 2 }",
            "colour: blue",
            ...okSections,
          ].join("\n"),
        ),
      );
      expect(errors).toEqual([
        "agents/alpha.yaml: description: is required",
        "agents/alpha.yaml: model.speed: is not a known field",
        "agents/alpha.yaml: concurrency: must be 1 or more",
        "agents/alpha.yaml: colour: is not a known field",
      ]);
    });

    it("reports an id that doesn't match its file, and invalid YAML", () => {
      expect(
        errorsOf({
          ...baseSetup(),
          "agents/beta.yaml":
            "id: gamma\nname: G\ndescription: d\nmodel: { id: m, thinking: t }\nconcurrency: 1\nslots: { role: r, handback: h }\n",
          "agents/delta.yaml": "id: [delta\n",
        }).map((line) => line.replace(/(\(yaml\): [^:]*).*/, "$1")),
      ).toEqual([
        "agents/beta.yaml: id: must match the file name (beta)",
        expect.stringMatching(/^agents\/delta\.yaml: \(yaml\): /),
      ]);
    });

    it("reports a file that isn't a mapping once", () => {
      expect(
        errorsOf({
          ...baseSetup(),
          "agents/beta.yaml": "- a\n- b\n",
          "agents/gamma.yaml": "text\n",
        }),
      ).toEqual([
        "agents/beta.yaml: (root): must be a mapping of fields",
        "agents/gamma.yaml: (root): must be a mapping of fields",
      ]);
    });

    it("treats an empty agent file as one with every field missing", () => {
      const errors = errorsOf({ ...baseSetup(), "agents/beta.yaml": "" });
      expect(errors).toContain("agents/beta.yaml: id: is required");
      // A target that lists the broken agent doesn't report it again.
      expect(errors.some((line) => line.startsWith("targets/"))).toBe(false);
    });

    it("refuses frontmatter on a global trait, and an opt-in trait with none", () => {
      expect(
        errorsOf({
          ...baseSetup(),
          "traits/global/01-a.md": "---\nsection: role\n---\nText.\n",
          "traits/plain.md": "No frontmatter.\n",
        }),
      ).toEqual([
        "traits/plain.md: section: is required: an opt-in trait names the slot it fills",
        "traits/global/01-a.md: (frontmatter): a global trait has no frontmatter: no section and no params",
      ]);
    });

    it("reports a missing setup directory and an unknown target", () => {
      const dir = join(writeSetup({}), "nowhere");
      expect(validate(dir)).toEqual([`${dir}: (dir): is not a setup directory: it doesn't exist`]);
      expect(run(writeSetup(baseSetup()), "other").errors).toEqual([
        "targets: other: is not a target of this setup",
      ]);
    });
  });

  describe("overrides", () => {
    it("reports overrides of things that don't exist", () => {
      expect(
        errorsOf({
          ...baseSetup(),
          "targets/t/target.yaml": [
            "id: t",
            "connector: fake",
            "workflows: [flow]",
            "agents: [alpha, beta]",
            "overrides:",
            "  workflows.flow.steps.nope: { replace: o.md }",
            "  workflows.flow.steps.done: { replace: o.md }",
            "  workflows.flow.steps.blocked: { append: o.md }",
            "  workflows.gone.steps.todo: { replace: o.md }",
            "  traits.global.99-none: { replace: o.md }",
            "  traits.none: { replace: o.md }",
            "  agents.alpha: { replace: o.md }",
            "  traits.global.01-a: { replace: missing.md }",
            "  traits.global.02-b: { replace: ../../../outside.md }",
          ].join("\n"),
          "targets/t/o.md": "Text.\n",
          "outside.md": "Out.\n",
        }),
      ).toEqual([
        "targets/t/target.yaml: overrides.agents.alpha: must be workflows.<id>.steps.<column>, traits.<id> or traits.global.<id>",
        "targets/t/target.yaml: overrides.traits.global.01-a.replace: missing.md doesn't exist",
        "targets/t/target.yaml: overrides.traits.global.02-b.replace: ../../../outside.md is outside the setup",
        "targets/t/target.yaml: overrides.workflows.flow.steps.nope: names column nope, which workflow flow doesn't have",
        "targets/t/target.yaml: overrides.workflows.flow.steps.done: column done has no handoff, so it has no step",
        "targets/t/target.yaml: overrides.workflows.flow.steps.blocked: appends to steps/blocked.md of workflow flow, which doesn't exist",
        "targets/t/target.yaml: overrides.workflows.gone.steps.todo: names workflow gone, which workflows doesn't list",
        "targets/t/target.yaml: overrides.traits.global.99-none: names global trait 99-none, which neither global folder has",
        "targets/t/target.yaml: overrides.traits.none: names trait none, which no traits folder has",
      ]);
    });

    it("reports an override that is a folder, not a file", () => {
      const errors = errorsOf({
        ...baseSetup(),
        "targets/t/target.yaml":
          "id: t\nconnector: fake\nworkflows: [flow]\nagents: [alpha, beta]\noverrides:\n  workflows.flow.steps.todo: { replace: notes }\n",
        "targets/t/notes/a.md": "A.\n",
      });
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatch(
        /^targets\/t\/target\.yaml: overrides\.workflows\.flow\.steps\.todo\.replace: notes can't be read: /,
      );
    });

    it("refuses a target global trait with a shared trait's name", () => {
      expect(
        errorsOf({
          ...baseSetup(),
          "traits/global/01-a.md": "Shared.\n",
          "targets/t/traits/global/01-a.md": "Own.\n",
        }),
      ).toEqual([
        "targets/t/traits/global/01-a.md: (file): has the name of the shared traits/global/01-a.md: change that one with an override instead",
      ]);
    });
  });

  describe("squads", () => {
    it("passes two squads that share a member", () => {
      const files = withSquads([
        "  one: { name: One, leader: alpha, members: [beta] }",
        "  two: { name: Two, leader: beta, members: [{ id: alpha, role: Helps. }] }",
      ]);
      expect(run(writeSetup(files)).errors).toEqual([]);
    });

    it("reports an unknown leader or member, a member listed twice and a repeated name", () => {
      expect(
        errorsOf(
          withSquads([
            "  one: { name: Same, leader: ghost, members: [nobody, beta, { id: beta, role: R }] }",
            "  two: { name: Same, leader: alpha, members: [alpha] }",
          ]),
        ),
      ).toEqual([
        "targets/t/target.yaml: squads.one.leader: ghost is not one of the target's agents",
        "targets/t/target.yaml: squads.one.members[0]: nobody is not one of the target's agents",
        "targets/t/target.yaml: squads.one.members[2]: lists beta twice",
        "targets/t/target.yaml: squads.two.name: Same is also the name of squad one",
      ]);
    });

    it("reports a missing name or leader, and a member that isn't an id or { id, role }", () => {
      expect(
        errorsOf(
          withSquads(["  one: { name: One }", "  two: { leader: alpha, members: [{ id: beta }] }"]),
        ),
      ).toEqual([
        "targets/t/target.yaml: squads.one.leader: is required",
        "targets/t/target.yaml: squads.two.name: is required",
        "targets/t/target.yaml: squads.two.members[0]: must be an agent id, or { id, role }",
      ]);
    });

    it("refuses squads written as a list", () => {
      expect(errorsOf(withSquads(["  - { name: One, leader: alpha }"]))).toEqual([
        "targets/t/target.yaml: squads: must be squads by id, like { product: { name, leader } }",
      ]);
    });

    it("refuses squad and squads together", () => {
      expect(
        errorsOf(
          withSquads(
            ["  one: { name: One, leader: beta }"],
            ["squad: { name: Old, leader: alpha }"],
          ),
        ),
      ).toEqual(["targets/t/target.yaml: squads: use squad or squads, not both"]);
    });

    it("refuses a squads instructions file that isn't there", () => {
      expect(
        errorsOf(withSquads(["  one: { name: One, leader: alpha, instructions: one.md }"])),
      ).toEqual(["targets/t/target.yaml: squads.one.instructions: one.md doesn't exist"]);
    });
  });
});

describe("slot fragments", () => {
  const tone = { "traits/tone.md": "---\nsection: role\nparams: { voice: string }\n---\nCalm.\n" };

  it("reports an unknown trait, a missing param and an unknown param at the fragment", () => {
    const files = withAgent(
      agent([
        ...okSections,
        "  boundaries:",
        "    - { id: nope }",
        "    - { id: tone }",
        "    - { id: tone, params: { voice: plain, extra: 1 } }",
      ]),
      tone,
    );
    expect(errorsOf(files)).toEqual([
      "agents/alpha.yaml: slots.boundaries[0]: no trait nope in targets/t/traits/ or traits/",
      "agents/alpha.yaml: slots.boundaries[1].params: trait tone needs param voice",
      "agents/alpha.yaml: slots.boundaries[2].params.extra: trait tone has no param extra",
    ]);
  });

  it("reports a fragment that is neither text nor { id, params }, at its index", () => {
    const files = withAgent(
      agent([
        ...okSections,
        "  boundaries:",
        "    - Text.",
        "    - { name: tone }",
        "    - 3",
        "    - { id: tone, extra: 1 }",
      ]),
      tone,
    );
    expect(errorsOf(files)).toEqual([
      "agents/alpha.yaml: slots.boundaries[1]: must be text, or { id, params }",
      "agents/alpha.yaml: slots.boundaries[2]: must be text, or { id, params }",
      "agents/alpha.yaml: slots.boundaries[3]: must be text, or { id, params }",
    ]);
  });

  it("reports slots that aren't a mapping", () => {
    expect(errorsOf(withAgent(agent(["slots: Text."])))).toEqual([
      "agents/alpha.yaml: slots: must be slots by id, like { role: <text> }",
    ]);
  });

  it("reports a slot that is neither text nor a list", () => {
    expect(errorsOf(withAgent(agent([...okSections, "  boundaries: { id: tone }"])))).toEqual([
      "agents/alpha.yaml: slots.boundaries: must be text, or a list of text and { id, params }",
    ]);
  });

  it("reports a slot the template doesn't have", () => {
    expect(errorsOf(withAgent(agent([...okSections, "  nope: [Text.]"])))).toEqual([
      "agents/alpha.yaml: slots.nope: template default has no slot nope",
    ]);
  });

  it("reports interpolation errors at the fragment", () => {
    expect(
      errorsOf(withAgent(agent([...okSections, "  boundaries: [Ok., '{{vars.nobody}}']"]))),
    ).toEqual([
      "agents/alpha.yaml: slots.boundaries[1]: {{vars.nobody}} is not defined by target t",
    ]);
  });

  it("takes a trait in a slot as { id, params }", () => {
    const files = withAgent(
      agent([...okSections, "  boundaries: [{ id: tone, params: { voice: plain } }]"]),
      tone,
    );
    expect(run(writeSetup(files)).errors).toEqual([]);
  });

  it("still takes a target's trait as a bare id or as { id, params }", () => {
    for (const traits of ["[tone]", "[{ id: tone }]", "[{ id: tone, params: {} }]"]) {
      const files = withTargetAgents(`[alpha, { id: beta, traits: ${traits} }]`, calmTone);
      expect(run(writeSetup(files)).errors).toEqual([]);
    }
  });

  it("reports a target's bad trait at its own field", () => {
    const files = withTargetAgents("[alpha, { id: beta, traits: [{ name: tone }] }]", calmTone);
    expect(errorsOf(files)).toEqual([
      "targets/t/target.yaml: agents[1].traits[0]: must be a trait id, or { id, params }",
    ]);
  });
});
