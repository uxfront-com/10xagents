// Renders one target of a setup: every agent's prompt, its workflows, the shared context, the
// squads and the automations.

import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";

import type { ColumnNames } from "./contract.ts";
import { BUILT_IN_TEMPLATES } from "./default-template.ts";
import type { Diagnostics } from "./diagnostics.ts";
import type { LoadedAgent, Setup, Skill, SourceText, Template, Trait } from "./loader.ts";
import type { Agent, Automation, Scalar, Target, TraitRef, Workflow } from "./schema.ts";
import { interpolate, joinBlocks, normalize } from "./text.ts";
import type { Scope } from "./text.ts";

export interface RenderOptions {
  /** Global traits go into the shared context once, and `{{global}}` renders nothing. */
  sharedContext?: boolean;
  /** The connector's platform name for each column. The default is the column's `name`, or its key. */
  columnNames?: (workflows: readonly Workflow[]) => ColumnNames;
}

/** A target, with `workspace` set: the target's id unless `target.yaml` gives one. */
export type RenderedTarget = Target & { workspace: string };

export interface RenderedAgent {
  id: string;
  name: string;
  description: string;
  /** The template the prompt was rendered with. */
  template: string;
  /** Where the agent runs, as the target names it. A connector matches it on its platform. */
  runtime?: string;
  /** `thinking` is missing when the setup gives the model no thinking level. */
  model: { id: string; thinking?: string };
  concurrency: number;
  skills: string[];
  /** The agent's default role in a squad: `squad.role`, or `member`. */
  role: string;
  /** The rendered prompt, with no trailing newline. */
  instructions: string;
}

export interface RenderedColumn {
  key: string;
  /** The column's platform name. */
  name: string;
  category?: string;
  handoff: string;
  next?: string;
  back?: string;
  builders?: string[];
  /** The rendered step, for a column that has one. */
  instructions?: string;
}

export interface RenderedWorkflow {
  id: string;
  entry: string;
  columns: RenderedColumn[];
}

export interface RenderedSquad {
  /** The squad's key in the target's `squads`, or `squad` for the single `squad` key. */
  id: string;
  name: string;
  leader: string;
  instructions: string;
  /** Each member's role, by agent id: only the squad's members. */
  members: Record<string, string>;
}

/** A skill the target gets: its name, and the folder that holds its files. */
export interface RenderedSkill {
  name: string;
  dir: string;
}

/** An automation: a prompt an agent or a squad runs on each of its schedules. */
export interface RenderedAutomation {
  id: string;
  /** The title the platform shows, unique in the target. */
  title: string;
  /** One of the two: the agent's id, or the squad's id in the target. */
  assignee: { agent: string } | { squad: string };
  mode: Automation["mode"];
  /** The title of the issue each run opens, in `create_issue` mode. `{{date}}` stays as it is. */
  issueTitle?: string;
  /** The target's schedules for it, or else the automation's own. */
  schedules: { cron: string; timezone: string }[];
  /** The rendered prompt, with no trailing newline. */
  prompt: string;
}

export interface RenderedSetup {
  target: RenderedTarget;
  agents: RenderedAgent[];
  workflows: RenderedWorkflow[];
  /**
   * The setup's `skills/` and the target's own, sorted by name. A target's skill replaces the
   * setup's skill with the same name.
   */
  skills: RenderedSkill[];
  /** The global traits, when the connector has a shared context. Empty otherwise. */
  sharedContext: string;
  /** Every squad of the target, in the order the target gives them. Empty when it has none. */
  squads: RenderedSquad[];
  /** @deprecated Read `squads`. The single `squad` key's squad, without `id`, exactly as before. */
  squad?: Omit<RenderedSquad, "id">;
  /** Every automation the target lists, in its order. Empty when it lists none. */
  automations: RenderedAutomation[];
}

interface Piece {
  file: string;
  field: string;
  text: string;
}

interface OverrideEntry {
  mode: "replace" | "append";
  source: SourceText;
}

const STEP_KEY = /^workflows\.([^.]+)\.steps\.([^.]+)$/;
const GLOBAL_KEY = /^traits\.global\.([^.]+)$/;
const TRAIT_KEY = /^traits\.([^.]+)$/;
const GLOBAL_PLACEHOLDER = /\{\{\s*global\s*\}\}/;
const SLOT_PLACEHOLDER = /\{\{\s*slot:([^{}\s]*)\s*\}\}/g;

const traitId = (ref: TraitRef): string => (typeof ref === "string" ? ref : ref.id);

/** Drops a block's blank first lines and trailing whitespace, keeping its indentation. */
const trimBlock = (block: string): string => block.replace(/^(?:[ \t]*\n)+/, "").trimEnd();

/** The column names a connector without `columnNames` gets: each column's `name`, or its key. */
export const defaultColumnNames = (workflows: readonly Workflow[]): ColumnNames =>
  Object.fromEntries(
    workflows.map((workflow) => [
      workflow.id,
      Object.fromEntries(workflow.columns.map((column) => [column.key, column.name ?? column.key])),
    ]),
  );

/**
 * Renders the target `slug` of `setup`. Every error goes to `diagnostics`. The result is
 * `undefined` only when the target doesn't exist. Check `diagnostics` before using it.
 */
export const renderTarget = (
  setup: Setup,
  slug: string,
  diagnostics: Diagnostics,
  options: RenderOptions = {},
): RenderedSetup | undefined => {
  const loaded = setup.targets.get(slug);
  if (!loaded) {
    if (!setup.broken.has(`target:${slug}`)) {
      diagnostics.add(resolve(setup.dir, "targets"), slug, "is not a target of this setup");
    }
    return undefined;
  }
  const { target } = loaded;
  const report = (file: string, field: string) => (message: string) =>
    diagnostics.add(file, field, message);
  const atTarget = (field: string, message: string) => diagnostics.add(loaded.file, field, message);

  /** A path from `target.yaml`, inside the setup. Reports it when it isn't there. */
  const targetFile = (path: string, field: string): SourceText | undefined => {
    const file = resolve(loaded.dir, path);
    const inside = relative(loaded.root, file);
    if (inside.startsWith("..") || isAbsolute(inside)) {
      atTarget(field, `${path} is outside the setup`);
      return undefined;
    }
    if (!existsSync(file)) {
      atTarget(field, `${path} doesn't exist`);
      return undefined;
    }
    try {
      return { file, text: normalize(readFileSync(file, "utf8")) };
    } catch (error) {
      atTarget(
        field,
        `${path} can't be read: ${error instanceof Error ? error.message : String(error)}`,
      );
      return undefined;
    }
  };

  // Overrides, by key. Their targets are checked once everything else is known.
  const overrides = new Map<string, OverrideEntry>();
  for (const [key, value] of Object.entries(target.overrides)) {
    const mode = "replace" in value ? "replace" : "append";
    const path = "replace" in value ? value.replace : value.append;
    if (!STEP_KEY.test(key) && !GLOBAL_KEY.test(key) && !TRAIT_KEY.test(key)) {
      atTarget(
        `overrides.${key}`,
        "must be workflows.<id>.steps.<column>, traits.<id> or traits.global.<id>",
      );
      continue;
    }
    const source = targetFile(path, `overrides.${key}.${mode}`);
    if (source) overrides.set(key, { mode, source });
  }
  const overridden = (key: string, base: Piece | undefined): Piece[] => {
    const entry = overrides.get(key);
    if (!entry) return base ? [base] : [];
    const piece = { file: entry.source.file, field: "body", text: entry.source.text };
    return entry.mode === "replace" || !base ? [piece] : [base, piece];
  };
  const renderPieces = (pieces: readonly Piece[], scope: Scope): string =>
    joinBlocks(
      pieces.map((piece) => interpolate(piece.text, scope, report(piece.file, piece.field))),
    );

  // Agents, the traits the target adds to each, with the entry's index, and the target's runtimes
  // and models.
  const agentIds = target.agents.map((entry) => (typeof entry === "string" ? entry : entry.id));
  const agents: LoadedAgent[] = [];
  const targetTraits = new Map<string, { index: number; traits: readonly TraitRef[] }>();
  const targetRuntimes = new Map<string, string>();
  const targetModels = new Map<string, Agent["model"]>();
  target.agents.forEach((entry, index) => {
    const id = agentIds[index] ?? "";
    if (agentIds.indexOf(id) !== index) {
      atTarget(`agents[${index}]`, `lists ${id} twice`);
      return;
    }
    if (typeof entry !== "string") {
      targetTraits.set(id, { index, traits: entry.traits });
      if (entry.runtime !== undefined) targetRuntimes.set(id, entry.runtime);
      if (entry.model) targetModels.set(id, entry.model);
    }
    const agent = setup.agents.get(id);
    if (agent) agents.push(agent);
    else if (!setup.broken.has(`agent:${id}`)) {
      atTarget(`agents[${index}]`, `no agent ${id} in agents/`);
    }
  });

  // Workflows, and the names their references render.
  const workflows: Workflow[] = [];
  const workflowFiles = new Map<string, string>();
  target.workflows.forEach((id, index) => {
    if (target.workflows.indexOf(id) !== index) {
      atTarget(`workflows[${index}]`, `lists ${id} twice`);
      return;
    }
    const loadedWorkflow = setup.workflows.get(id);
    if (!loadedWorkflow) {
      if (!setup.broken.has(`workflow:${id}`)) {
        atTarget(`workflows[${index}]`, `no workflow ${id} in workflows/`);
      }
      return;
    }
    workflows.push(loadedWorkflow.workflow);
    workflowFiles.set(id, loadedWorkflow.file);
    for (const column of loadedWorkflow.workflow.columns) {
      const handler = column.handoff.startsWith("agent:") ? column.handoff.slice(6) : undefined;
      for (const agent of [...(handler ? [handler] : []), ...(column.builders ?? [])]) {
        if (setup.agents.has(agent) && !agentIds.includes(agent)) {
          atTarget(
            `workflows[${index}]`,
            `column ${column.key} of workflow ${id} names agent ${agent}, which agents doesn't list`,
          );
        }
      }
    }
  });
  const names = (options.columnNames ?? defaultColumnNames)(workflows);
  const workflowScope: Scope["workflows"] = new Map(
    workflows.map((workflow) => {
      const own = names[workflow.id] ?? {};
      const nameOf = (key: string) =>
        own[key] ?? workflow.columns.find((column) => column.key === key)?.name ?? key;
      return [
        workflow.id,
        {
          entry: nameOf(workflow.entry),
          columns: new Map(workflow.columns.map((column) => [column.key, nameOf(column.key)])),
        },
      ];
    }),
  );
  const scope: Scope = { target: slug, vars: target.vars, workflows: workflowScope };

  // Global traits: the setup's, then the target's own, each in file-name order.
  const sharedIds = new Set(setup.globals.map((trait) => trait.id));
  const globals = [
    ...setup.globals,
    ...loaded.globals.filter((trait) => {
      if (!sharedIds.has(trait.id)) return true;
      diagnostics.add(
        trait.file,
        "(file)",
        `has the name of the shared traits/global/${trait.id}.md: change that one with an override instead`,
      );
      return false;
    }),
  ];
  const globalText = joinBlocks(
    globals.map((trait) =>
      renderPieces(
        overridden(`traits.global.${trait.id}`, {
          file: trait.file,
          field: "body",
          text: trait.body,
        }),
        scope,
      ),
    ),
  );
  const sharedContext = options.sharedContext ? globalText : "";
  const inlineGlobals = options.sharedContext ? "" : globalText;

  // Templates and traits resolve in the target's folder first, then the setup's.
  const findTemplate = (id: string): Template | undefined =>
    loaded.templates.get(id) ?? setup.templates.get(id) ?? BUILT_IN_TEMPLATES.get(id);
  const findTrait = (id: string): Trait | undefined =>
    loaded.traits.get(id) ?? setup.traits.get(id);
  const missingTemplate = (id: string) =>
    `no template ${id} in targets/${slug}/templates/, templates/ or the built-ins`;

  const renderAgent = ({ file, agent }: LoadedAgent): RenderedAgent | undefined => {
    let template: Template | undefined;
    if (agent.template !== undefined) {
      template = findTemplate(agent.template);
      if (!template && !setup.broken.has(`template:${agent.template}`)) {
        diagnostics.add(file, "template", missingTemplate(agent.template));
      }
    } else if (target.template !== undefined) {
      template = findTemplate(target.template);
      if (!template && !setup.broken.has(`template:${target.template}`)) {
        atTarget("template", missingTemplate(target.template));
      }
    } else template = findTemplate("default");
    if (!template) return undefined;
    checkTemplate(template, diagnostics);

    const role = agent.squad?.role ?? "member";
    const runtime = targetRuntimes.get(agent.id);
    const model = targetModels.get(agent.id) ?? agent.model;
    const agentScope: Scope = {
      ...scope,
      agent: {
        id: agent.id,
        name: agent.name,
        description: agent.description,
        template: template.id,
        ...(runtime === undefined ? {} : { runtime }),
        model,
        concurrency: agent.concurrency,
        squad: { role },
      },
    };

    const content = new Map<string, string[]>();
    const fill = (slot: string, text: string) =>
      content.set(slot, [...(content.get(slot) ?? []), text]);
    /**
     * Adds one trait's text to `slot`, or to the slot its `section:` names, reporting errors at
     * `field` of `at`.
     */
    const addTrait = (ref: TraitRef, at: string, field: string, slot?: string) => {
      const id = traitId(ref);
      const given = typeof ref === "string" ? {} : ref.params;
      const trait = findTrait(id);
      if (!trait) {
        if (!setup.broken.has(`trait:${id}`)) {
          diagnostics.add(at, field, `no trait ${id} in targets/${slug}/traits/ or traits/`);
        }
        return;
      }
      if (slot === undefined && !template.slots.has(trait.section)) {
        diagnostics.add(
          at,
          field,
          `trait ${id} fills slot ${trait.section}, which template ${template.id} doesn't have`,
        );
        return;
      }
      const values: Record<string, Scalar> = {};
      for (const [param, value] of Object.entries(given)) {
        const decl = trait.params[param];
        if (!decl) {
          diagnostics.add(at, `${field}.params.${param}`, `trait ${id} has no param ${param}`);
        } else if (typeof value !== decl.type) {
          diagnostics.add(at, `${field}.params.${param}`, `must be a ${decl.type}`);
        } else values[param] = value;
      }
      for (const [param, decl] of Object.entries(trait.params)) {
        if (Object.hasOwn(given, param)) continue;
        if (decl.default === undefined) {
          diagnostics.add(at, `${field}.params`, `trait ${id} needs param ${param}`);
          // A stand-in, so the trait's own text doesn't report the same param again.
          values[param] = "";
        } else values[param] = decl.default;
      }
      const pieces = overridden(`traits.${id}`, {
        file: trait.file,
        field: "body",
        text: trait.body,
      });
      fill(
        slot ?? trait.section,
        renderPieces(pieces, { ...agentScope, params: { trait: id, values } }),
      );
    };
    // The agent's fragments, each slot's in list order: text as it is, and a trait where it's listed.
    const has = new Set<string>();
    for (const [slot, value] of Object.entries(agent.slots)) {
      if (!template.slots.has(slot)) {
        diagnostics.add(file, `slots.${slot}`, `template ${template.id} has no slot ${slot}`);
        continue;
      }
      if (typeof value === "string") {
        fill(slot, interpolate(value, agentScope, report(file, `slots.${slot}`)));
        continue;
      }
      value.forEach((fragment, index) => {
        const field = `slots.${slot}[${index}]`;
        if (typeof fragment === "string") {
          fill(slot, interpolate(fragment, agentScope, report(file, field)));
        } else {
          has.add(fragment.id);
          addTrait(fragment, file, field, slot);
        }
      });
    }
    // The target's traits come after the agent's fragments, each in its `section:` slot.
    const added = targetTraits.get(agent.id);
    added?.traits.forEach((ref, index) => {
      const field = `agents[${added.index}].traits[${index}]`;
      const id = traitId(ref);
      if (has.has(id)) {
        atTarget(field, `agent ${agent.id} already has trait ${id}`);
        return;
      }
      has.add(id);
      addTrait(ref, loaded.file, field);
    });

    const slotText = new Map<string, string>();
    for (const [slot, def] of template.slots) {
      const text = joinBlocks(content.get(slot) ?? []);
      if (def.required && !text) {
        diagnostics.add(file, `slots.${slot}`, `is empty, and template ${template.id} requires it`);
      }
      slotText.set(slot, text && def.heading ? `## ${def.heading}\n\n${text}` : text);
    }
    const body = template.body
      .split(/\n[ \t]*\n/)
      .map((block) =>
        trimBlock(
          interpolate(
            block,
            { ...agentScope, slot: (id) => slotText.get(id), global: () => inlineGlobals },
            report(template.file, "body"),
          ),
        ),
      )
      .filter(Boolean)
      .join("\n\n");
    const instructions = GLOBAL_PLACEHOLDER.test(template.body)
      ? body
      : joinBlocks([body, inlineGlobals]);

    return {
      id: agent.id,
      name: agent.name,
      description: agent.description,
      template: template.id,
      ...(runtime === undefined ? {} : { runtime }),
      model: { ...model },
      concurrency: agent.concurrency,
      skills: [...agent.skills],
      role,
      instructions,
    };
  };

  const renderedAgents = agents.flatMap((agent) => renderAgent(agent) ?? []);

  // Workflow steps, with the target's overrides.
  const renderedWorkflows = workflows.map((workflow): RenderedWorkflow => {
    const loadedWorkflow = setup.workflows.get(workflow.id);
    const own = workflowScope.get(workflow.id);
    return {
      id: workflow.id,
      entry: workflow.entry,
      columns: workflow.columns.map((column): RenderedColumn => {
        const step = loadedWorkflow?.steps.get(column.key);
        const pieces = overridden(
          `workflows.${workflow.id}.steps.${column.key}`,
          step ? { file: step.file, field: "body", text: step.text } : undefined,
        );
        const instructions = pieces.length > 0 ? renderPieces(pieces, scope) : undefined;
        return {
          key: column.key,
          name: own?.columns.get(column.key) ?? column.key,
          ...(column.category === undefined ? {} : { category: column.category }),
          handoff: column.handoff,
          ...(column.next === undefined ? {} : { next: column.next }),
          ...(column.back === undefined ? {} : { back: column.back }),
          ...(column.builders === undefined ? {} : { builders: [...column.builders] }),
          ...(instructions === undefined ? {} : { instructions }),
        };
      }),
    };
  });

  // Every override must change something that exists.
  for (const [key, { mode }] of overrides) {
    const field = `overrides.${key}`;
    const step = STEP_KEY.exec(key);
    if (step) {
      const [, id = "", columnKey = ""] = step;
      const workflow = workflows.find((candidate) => candidate.id === id);
      const column = workflow?.columns.find((candidate) => candidate.key === columnKey);
      if (!workflow) atTarget(field, `names workflow ${id}, which workflows doesn't list`);
      else if (!column)
        atTarget(field, `names column ${columnKey}, which workflow ${id} doesn't have`);
      else if (column.handoff === "none") {
        atTarget(field, `column ${columnKey} has no handoff, so it has no step`);
      } else if (mode === "append" && !setup.workflows.get(id)?.steps.has(columnKey)) {
        atTarget(field, `appends to steps/${columnKey}.md of workflow ${id}, which doesn't exist`);
      }
      continue;
    }
    const global = GLOBAL_KEY.exec(key);
    if (global) {
      if (!globals.some((trait) => trait.id === global[1])) {
        atTarget(field, `names global trait ${global[1]}, which neither global folder has`);
      }
      continue;
    }
    const id = TRAIT_KEY.exec(key)?.[1] ?? "";
    if (!findTrait(id)) atTarget(field, `names trait ${id}, which no traits folder has`);
  }

  // The squads: the single `squad` key's, with every agent, or each of `squads`, with its own.
  const roles = new Map(renderedAgents.map((agent) => [agent.id, agent.role]));
  const squadText = (source: SourceText | undefined): string =>
    source ? renderPieces([{ file: source.file, field: "body", text: source.text }], scope) : "";
  let squad: Omit<RenderedSquad, "id"> | undefined;
  if (target.squad) {
    const { name, leader } = target.squad;
    if (!agentIds.includes(leader)) atTarget("squad.leader", notAgent(leader));
    squad = {
      name,
      leader,
      instructions: squadText(
        target.squad.instructions === undefined
          ? (loaded.squad ?? setup.squad)
          : targetFile(target.squad.instructions, "squad.instructions"),
      ),
      members: Object.fromEntries(roles),
    };
  }
  if (target.squad && Object.keys(target.squads).length > 0) {
    atTarget("squads", "use squad or squads, not both");
  }
  const squadNames = new Map<string, string>();
  const squads: RenderedSquad[] = squad ? [{ id: "squad", ...squad }] : [];
  for (const [id, { name, leader, members, instructions }] of Object.entries(target.squads)) {
    const field = `squads.${id}`;
    const other = squadNames.get(name);
    if (other === undefined) squadNames.set(name, id);
    else atTarget(`${field}.name`, `${name} is also the name of squad ${other}`);
    if (!agentIds.includes(leader)) atTarget(`${field}.leader`, notAgent(leader));
    // The leader first, then each member, with its role here, else its default role.
    const memberRoles = new Map<string, string | undefined>([[leader, undefined]]);
    const listed = new Set<string>();
    members.forEach((member, index) => {
      const agent = typeof member === "string" ? member : member.id;
      if (listed.has(agent)) atTarget(`${field}.members[${index}]`, `lists ${agent} twice`);
      else if (!agentIds.includes(agent)) atTarget(`${field}.members[${index}]`, notAgent(agent));
      listed.add(agent);
      if (typeof member !== "string") memberRoles.set(agent, member.role);
      else if (!memberRoles.has(agent)) memberRoles.set(agent, undefined);
    });
    squads.push({
      id,
      name,
      leader,
      instructions: squadText(
        instructions === undefined
          ? (loaded.squads.get(id) ?? setup.squads.get(id))
          : targetFile(instructions, `${field}.instructions`),
      ),
      members: Object.fromEntries(
        [...memberRoles].flatMap(([agent, role]) => {
          const fallback = roles.get(agent);
          return fallback === undefined ? [] : [[agent, role ?? fallback]];
        }),
      ),
    });
  }

  // Automations: the target's schedules replace the automation's own, and its assignee is one of
  // the target's agents or squads.
  const automationIds = target.automations.map((entry) =>
    typeof entry === "string" ? entry : entry.id,
  );
  const titles = new Map<string, string>();
  const automations = target.automations.flatMap((entry, index): RenderedAutomation[] => {
    const id = automationIds[index] ?? "";
    const field = `automations[${index}]`;
    if (automationIds.indexOf(id) !== index) {
      atTarget(field, `lists ${id} twice`);
      return [];
    }
    const loadedAutomation = setup.automations.get(id);
    if (!loadedAutomation) {
      if (!setup.broken.has(`automation:${id}`)) {
        atTarget(field, `no automation ${id} in automations/`);
      }
      return [];
    }
    const { file, automation, body } = loadedAutomation;
    const other = titles.get(automation.title);
    if (other === undefined) titles.set(automation.title, id);
    else
      diagnostics.add(
        file,
        "title",
        `${automation.title} is also the title of automation ${other}`,
      );
    if (automation.agent !== undefined && !agentIds.includes(automation.agent)) {
      diagnostics.add(file, "agent", `${automation.agent} is not one of target ${slug}'s agents`);
    }
    if (automation.squad !== undefined && !squads.some((one) => one.id === automation.squad)) {
      diagnostics.add(file, "squad", `${automation.squad} is not one of target ${slug}'s squads`);
    }
    const prompt = renderPieces([{ file, field: "body", text: body }], scope);
    if (!prompt) diagnostics.add(file, "body", "is empty: the prompt is what each run is asked");
    const schedules = typeof entry === "string" ? automation.schedules : entry.schedules;
    return [
      {
        id,
        title: automation.title,
        assignee:
          automation.agent === undefined
            ? { squad: automation.squad ?? "" }
            : { agent: automation.agent },
        mode: automation.mode,
        ...(automation.issue_title === undefined ? {} : { issueTitle: automation.issue_title }),
        schedules: schedules.map(({ cron, timezone }) => ({ cron, timezone })),
        prompt,
      },
    ];
  });

  // Skills: the target's own first, so it replaces the setup's skill with its name.
  const skills = new Map<string, Skill>([...setup.skills, ...loaded.skills]);

  return {
    target: { ...target, workspace: target.workspace ?? target.id },
    agents: renderedAgents,
    workflows: renderedWorkflows,
    skills: [...skills.values()]
      .toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((skill) => ({ name: skill.id, dir: skill.dir })),
    sharedContext,
    squads,
    ...(squad ? { squad } : {}),
    automations,
  };
};

const notAgent = (agent: string) => `${agent} is not one of the target's agents`;

/** A template must place every slot it declares. */
export const checkTemplate = (template: Template, diagnostics: Diagnostics): void => {
  const placed = new Set([...template.body.matchAll(SLOT_PLACEHOLDER)].map((match) => match[1]));
  for (const slot of template.slots.keys()) {
    if (!placed.has(slot)) {
      diagnostics.add(
        template.file,
        `slots.${slot}`,
        `is never placed: the body has no {{slot:${slot}}}`,
      );
    }
  }
};
