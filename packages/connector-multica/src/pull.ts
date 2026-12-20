// Reads a workspace's state from Multica: everything `plan` compares, in one pass.

import type { PullOptions, RenderedTarget } from "10xagents";

import type { Env, MulticaCli } from "./multica.ts";
import { findMultica, homeOf, runJson } from "./multica.ts";
import { pickProfile } from "./profiles.ts";

export interface LiveWorkspace {
  id: string;
  name: string;
  slug: string;
}

export interface LiveMember {
  user_id: string;
  name: string;
  email?: string;
}

export interface LiveSkill {
  id: string;
  name: string;
  /** Every file, by path, as stored. `SKILL.md` is the skill's content. */
  files: Record<string, string>;
}

/** A runtime: an agent CLI on one machine. */
export interface LiveRuntime {
  id: string;
  /** The name `multica runtime list` prints. */
  name: string;
  /** The name its owner gave it in Multica, when they gave one. */
  custom_name?: string;
  /** The agent CLI it runs, like `claude` or `codex`. */
  provider: string;
  status: string;
}

export interface LiveAgent {
  id: string;
  name: string;
  description: string;
  /** The id of the runtime the agent runs on. */
  runtime_id: string;
  model: string;
  thinking_level: string;
  max_concurrent_tasks: string;
  instructions: string;
  skills: { name: string; enabled: boolean }[];
}

export interface LiveSquad {
  id: string;
  name: string;
  instructions: string;
  leader_id: string;
  members: { member_id: string; member_type: string; role: string }[];
}

export interface LiveStep {
  status_key: string;
  handler?: { type: string; id?: string };
  instructions?: string;
  next_status_key?: string;
  back_status_key?: string;
}

/** An autopilot's schedule, webhook or API trigger. */
export interface LiveTrigger {
  id: string;
  kind: string;
  enabled: boolean;
  /** A schedule's cron, `""` for another kind. */
  cron_expression: string;
  /** A schedule's time zone, `UTC` when Multica gives none. */
  timezone: string;
}

export interface LiveAutopilot {
  id: string;
  title: string;
  /** The run prompt, which ends with the sync's marker on an autopilot it made or adopted. */
  description: string;
  /** `agent` or `squad`. */
  assignee_type: string;
  assignee_id: string;
  execution_mode: string;
  issue_title_template: string;
  triggers: LiveTrigger[];
}

/** The workspace's autopilots that aren't archived, or why they can't be read. */
export type LiveAutopilots = LiveAutopilot[] | { problem: string };

/** The Default workflow, or why it can't be synced. */
export type LiveWorkflow =
  | { problem: string }
  | { id: string; steps: LiveStep[]; project_ids: string[] };

/** The Multica connector's live state. */
export type MulticaLive = {
  connector: "multica";
  cli: MulticaCli;
  /** The profile's name, `""` for the default one. */
  profile: string;
  workspace: LiveWorkspace;
  context: string;
  members: LiveMember[];
  skills: LiveSkill[];
  /** The workspace's runtimes. Empty when the target names none, since no one reads them then. */
  runtimes: LiveRuntime[];
  agents: LiveAgent[];
  /** Each squad of the target that the workspace has, found by its name. */
  squads: LiveSquad[];
  /**
   * @deprecated Read `squads`. The single `squad` key's squad, `null` when the target has none or
   * the workspace has none with its name.
   */
  squad: LiveSquad | null;
  workflow: LiveWorkflow;
  projects: { id: string; name: string }[];
  autopilots: LiveAutopilots;
};

/** A record read from Multica's JSON. */
type Row = Record<string, unknown>;

const isRow = (value: unknown): value is Row =>
  !!value && typeof value === "object" && !Array.isArray(value);
const rows = (value: unknown, what: string): Row[] => {
  if (!Array.isArray(value)) throw new Error(`multica ${what}: expected a list`);
  return value.filter(isRow);
};
const row = (value: unknown, what: string): Row => {
  if (!isRow(value)) throw new Error(`multica ${what}: expected an object`);
  return value;
};
/** A string or number field as text. Anything else is empty. */
const text = (value: unknown): string =>
  typeof value === "string"
    ? value
    : typeof value === "number" || typeof value === "boolean"
      ? String(value)
      : "";

export interface PullContext {
  env: Env;
  desktop?: string;
}

/** Reads the workspace `target` syncs to, with the profile and workspace `options` choose. */
export const pull = async (
  target: RenderedTarget,
  options: PullOptions,
  context: PullContext,
): Promise<MulticaLive> => {
  const log = options.log ?? (() => {});
  const bin = findMultica(context.env, context.desktop);
  const profile = await pickProfile(homeOf(context.env), options.profile, options.ask);
  const cli: MulticaCli = {
    bin,
    profileArgs: profile ? ["--profile", profile] : [],
    env: context.env,
  };
  log(`Profile: ${profile || "(default)"}`);

  const want = options.workspace ?? target.workspace;
  const workspaces = rows(runJson(cli, ["workspace", "list"]), "workspace list");
  const found = workspaces.find((ws) => [ws.id, ws.slug, ws.name].includes(want));
  if (!found) throw new Error(`no workspace ${want} for this profile`);
  const workspace: LiveWorkspace = {
    id: text(found.id),
    name: text(found.name),
    slug: text(found.slug),
  };
  log(`Workspace: ${workspace.name}`);
  const id = workspace.id;
  const json = (args: string[], scoped = true) => runJson(cli, args, scoped ? id : undefined);

  const agentContext = text(row(json(["workspace", "get", id], false), "workspace get").context);
  const members = rows(
    json(["workspace", "member", "list", id], false),
    "workspace member list",
  ).map((member): LiveMember => ({
    user_id: text(member.user_id),
    name: text(member.name),
    ...(member.email === undefined ? {} : { email: text(member.email) }),
  }));

  const skills = rows(json(["skill", "list"]), "skill list").map((listed): LiveSkill => {
    const full = row(json(["skill", "get", text(listed.id), "--with-content"]), "skill get");
    const files: Record<string, string> = { "SKILL.md": text(full.content) };
    for (const file of rows(full.files ?? [], "skill get")) {
      files[text(file.path)] = text(file.content);
    }
    return { id: text(listed.id), name: text(listed.name), files };
  });

  const namesRuntime = target.agents.some(
    (entry) => typeof entry !== "string" && entry.runtime !== undefined,
  );
  const runtimes = (namesRuntime ? rows(json(["runtime", "list"]), "runtime list") : []).map(
    (runtime): LiveRuntime => ({
      id: text(runtime.id),
      name: text(runtime.name),
      ...(runtime.custom_name ? { custom_name: text(runtime.custom_name) } : {}),
      provider: text(runtime.provider),
      status: text(runtime.status),
    }),
  );

  const agents = rows(json(["agent", "list"]), "agent list").map((listed): LiveAgent => {
    const full = row(json(["agent", "get", text(listed.id)]), "agent get");
    return {
      id: text(listed.id),
      name: text(listed.name),
      description: text(full.description),
      runtime_id: text(full.runtime_id),
      model: text(full.model),
      thinking_level: text(full.thinking_level),
      max_concurrent_tasks: text(full.max_concurrent_tasks),
      instructions: text(full.instructions),
      skills: rows(full.skills ?? [], "agent get").map((skill) => ({
        name: text(skill.name),
        enabled: skill.enabled !== false,
      })),
    };
  });

  const squadNames = [
    ...(target.squad ? [target.squad.name] : []),
    ...Object.values(target.squads).map((squad) => squad.name),
  ];
  const listedSquads = squadNames.length > 0 ? rows(json(["squad", "list"]), "squad list") : [];
  const squads = squadNames.flatMap((name): LiveSquad[] => {
    const listed = listedSquads.find((candidate) => candidate.name === name);
    if (!listed) return [];
    const full = row(json(["squad", "get", text(listed.id)]), "squad get");
    return [
      {
        id: text(listed.id),
        name,
        instructions: text(full.instructions),
        leader_id: text(full.leader_id),
        members: rows(json(["squad", "member", "list", text(listed.id)]), "squad member list").map(
          (member) => ({
            member_id: text(member.member_id),
            member_type: text(member.member_type),
            role: text(member.role),
          }),
        ),
      },
    ];
  });

  const autopilots = pullAutopilots(json);
  const workflow = pullWorkflow(json);
  const projects = rows(json(["project", "list"]), "project list").map((project) => ({
    id: text(project.id),
    name: text(project.title ?? project.name),
  }));

  return {
    connector: "multica",
    cli,
    profile,
    workspace,
    context: agentContext,
    members,
    skills,
    runtimes,
    agents,
    squads,
    squad: squads.find((squad) => squad.name === target.squad?.name) ?? null,
    workflow,
    projects,
    autopilots,
  };
};

/** The status of an autopilot that was deleted, which may still be listed. */
const ARCHIVED = "archived";
/** The time zone Multica runs a schedule in when it has none. */
const DEFAULT_TIMEZONE = "UTC";

/** A CLI or server too old to know a command, as its error says. */
const unknownCommand = (message: string): boolean =>
  /unknown command|unknown flag|returned 404/i.test(message);

/**
 * Every autopilot that isn't archived, each with its triggers. `autopilot get` gives the autopilot
 * and its triggers in one answer, so no `trigger-list` is needed.
 */
const pullAutopilots = (json: (args: string[]) => unknown): LiveAutopilots => {
  let listed: Row[];
  try {
    listed = rows(row(json(["autopilot", "list"]), "autopilot list").autopilots, "autopilot list");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (unknownCommand(message)) {
      return { problem: "this multica CLI or server has no autopilots: update it" };
    }
    throw error;
  }
  return listed
    .filter((autopilot) => autopilot.status !== ARCHIVED)
    .map((listedAutopilot): LiveAutopilot => {
      const full = row(json(["autopilot", "get", text(listedAutopilot.id)]), "autopilot get");
      const autopilot = row(full.autopilot, "autopilot get");
      return {
        id: text(autopilot.id),
        title: text(autopilot.title),
        description: text(autopilot.description),
        // Older servers leave the type out, for an agent.
        assignee_type: text(autopilot.assignee_type) || "agent",
        assignee_id: text(autopilot.assignee_id),
        execution_mode: text(autopilot.execution_mode),
        issue_title_template: text(autopilot.issue_title_template),
        triggers: rows(full.triggers ?? [], "autopilot get").map((trigger) => ({
          id: text(trigger.id),
          kind: text(trigger.kind),
          enabled: trigger.enabled !== false,
          cron_expression: text(trigger.cron_expression),
          timezone: text(trigger.timezone) || DEFAULT_TIMEZONE,
        })),
      };
    });
};

const pullWorkflow = (json: (args: string[]) => unknown): LiveWorkflow => {
  let listed: Row[];
  try {
    listed = rows(json(["workflow", "list"]), "workflow list");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/unknown command|unknown flag/i.test(message)) {
      return {
        problem:
          "this multica CLI has no `workflow` command: update it, or build the workflow by hand",
      };
    }
    if (/returned 404/.test(message)) {
      return {
        problem: "this Multica server has no workflows: update it, or build the workflow by hand",
      };
    }
    throw error;
  }
  const found = listed.find((workflow) => workflow.is_default === true);
  if (!found) return { problem: "Multica listed no Default workflow" };
  const full = row(json(["workflow", "get", text(found.id)]), "workflow get");
  return {
    id: text(found.id),
    steps: rows(full.steps ?? [], "workflow get").map(toStep),
    project_ids: Array.isArray(full.project_ids) ? full.project_ids.map(text) : [],
  };
};

/** A step as Multica returns it, with only the fields the sync compares. */
export const toStep = (step: Row): LiveStep => {
  const handler = isRow(step.handler) ? step.handler : null;
  return {
    status_key: text(step.status_key),
    ...(handler
      ? {
          handler: {
            type: text(handler.type),
            ...(handler.id === undefined || handler.id === null ? {} : { id: text(handler.id) }),
          },
        }
      : {}),
    ...(step.instructions === undefined ? {} : { instructions: text(step.instructions) }),
    ...(step.next_status_key ? { next_status_key: text(step.next_status_key) } : {}),
    ...(step.back_status_key ? { back_status_key: text(step.back_status_key) } : {}),
  };
};
