// Plans a target's automations as Multica autopilots. An autopilot the sync made or adopted ends
// its description with a hidden marker that names the target and the automation, so the sync
// deletes only its own autopilots and leaves a person's alone.

import type { RenderedAutomation, RenderedSetup } from "10xagents";

import type { LiveAgent, LiveAutopilot, LiveTrigger, MulticaLive } from "./pull.ts";
import { differ, norm, preview, textDiff } from "./text.ts";

/** An autopilot's assignee, as `create` and `update` take it: by id, never by name. */
export type Assignee = { type: "agent" | "squad"; id: string };

export interface Schedule {
  cron: string;
  timezone: string;
}

/** What `apply` does for one autopilot change. */
export type AutopilotOperation =
  | {
      op: "autopilot-create";
      title: string;
      description: string;
      assignee: Assignee;
      mode: string;
      issueTitle?: string;
      schedules: Schedule[];
    }
  | { op: "autopilot-update"; autopilot: string; args: string[] }
  | { op: "autopilot-delete"; autopilot: string }
  | { op: "trigger-add"; autopilot: string; schedule: Schedule }
  | { op: "trigger-update"; autopilot: string; trigger: string; args: string[] }
  | { op: "trigger-delete"; autopilot: string; trigger: string };

const MARKER = /\n*<!-- 10xagents: ([^\s/]+)\/([^\s/]+) -->\s*$/;
const SCHEDULE = "schedule";
const KIND = "automation";

/** The hidden line that marks an autopilot as automation `id` of target `target`. */
export const marker = (target: string, id: string): string => `<!-- 10xagents: ${target}/${id} -->`;

/** The target and automation an autopilot's description names, when it has the marker. */
export const markOf = (description: string): { target: string; id: string } | undefined => {
  const match = MARKER.exec(description);
  return match ? { target: match[1] ?? "", id: match[2] ?? "" } : undefined;
};

interface Emit {
  change: (
    kind: string,
    id: string,
    summary: string,
    operation: AutopilotOperation,
    diff?: string,
  ) => void;
  manual: (kind: string, id: string, summary: string) => void;
  liveById: ReadonlyMap<string, LiveAgent>;
}

/** The live assignee of `automation`, or why it isn't in the workspace. */
const assigneeOf = (
  automation: RenderedAutomation,
  rendered: RenderedSetup,
  live: MulticaLive,
  liveById: ReadonlyMap<string, LiveAgent>,
): Assignee | { problem: string } => {
  if ("agent" in automation.assignee) {
    const id = automation.assignee.agent;
    const name = rendered.agents.find((agent) => agent.id === id)?.name ?? id;
    const found = liveById.get(id) ?? live.agents.find((agent) => agent.name === name);
    return found
      ? { type: "agent", id: found.id }
      : { problem: `agent ${name}: no agent with this name; create it first` };
  }
  const id = automation.assignee.squad;
  const name = rendered.squads.find((squad) => squad.id === id)?.name ?? id;
  const found = live.squads.find((squad) => squad.name === name);
  return found
    ? { type: "squad", id: found.id }
    : { problem: `squad ${name}: no squad with this name; create it first` };
};

const assigneeArgs = (assignee: Assignee): string[] =>
  assignee.type === "agent" ? ["--agent", assignee.id] : ["--squad-id", assignee.id];

/**
 * Plans every automation of `rendered` against the workspace's autopilots: creates, updates, the
 * schedule triggers that differ, and the deletes of this target's autopilots it no longer lists.
 */
export const planAutomations = (
  rendered: RenderedSetup,
  live: MulticaLive,
  { change, manual, liveById }: Emit,
): void => {
  const target = rendered.target.id;
  if ("problem" in live.autopilots) {
    if (rendered.automations.length > 0) manual(KIND, "autopilots", live.autopilots.problem);
    return;
  }
  const autopilots = live.autopilots;
  const matched = new Set<string>();

  for (const automation of rendered.automations) {
    const { id, title } = automation;
    // This target's autopilot for it first, then one with its title that no target has marked.
    const own = autopilots.find((autopilot) => {
      const mark = markOf(autopilot.description);
      return mark?.target === target && mark.id === id;
    });
    const sameTitle = autopilots.filter((autopilot) => autopilot.title === title);
    const found = own ?? sameTitle.find((autopilot) => !markOf(autopilot.description));
    if (!found) {
      const other = sameTitle.map((autopilot) => markOf(autopilot.description)).find(Boolean);
      if (other) {
        manual(
          KIND,
          id,
          `${title}: an autopilot with this title belongs to target ${other.target}; left alone, so rename one of them`,
        );
        continue;
      }
    }
    if (found) matched.add(found.id);

    const assignee = assigneeOf(automation, rendered, live, liveById);
    if ("problem" in assignee) {
      manual(KIND, id, `${title}: ${assignee.problem}`);
      continue;
    }
    const description = `${automation.prompt}\n\n${marker(target, id)}`;
    if (!found) {
      change(KIND, id, `+ ${title} (new)`, {
        op: "autopilot-create",
        title,
        description,
        assignee,
        mode: automation.mode,
        ...(automation.issueTitle === undefined ? {} : { issueTitle: automation.issueTitle }),
        schedules: automation.schedules,
      });
      continue;
    }
    planUpdate(automation, found, description, assignee, change);
    planTriggers(automation, found, change);
  }

  // This target's autopilots for automations it no longer lists.
  for (const autopilot of autopilots) {
    const mark = markOf(autopilot.description);
    if (mark?.target !== target || matched.has(autopilot.id)) continue;
    change(KIND, mark.id, `- ${autopilot.title}`, {
      op: "autopilot-delete",
      autopilot: autopilot.id,
    });
  }
};

const planUpdate = (
  automation: RenderedAutomation,
  found: LiveAutopilot,
  description: string,
  assignee: Assignee,
  change: Emit["change"],
): void => {
  const args: string[] = [];
  const notes: string[] = [];
  if (found.title !== automation.title) {
    args.push("--title", automation.title);
    notes.push(`title: ${preview(found.title)} → ${preview(automation.title)}`);
  }
  const { lines, diff } = textDiff(norm(found.description), norm(description));
  if (lines) {
    args.push("--description", description);
    notes.push(`prompt (${differ(lines)})`);
  }
  if (found.assignee_type !== assignee.type || found.assignee_id !== assignee.id) {
    args.push(...assigneeArgs(assignee));
    notes.push("assignee");
  }
  if (found.execution_mode !== automation.mode) {
    args.push("--mode", automation.mode);
    notes.push(`mode: ${found.execution_mode} → ${automation.mode}`);
  }
  const issueTitle = automation.issueTitle ?? "";
  if (found.issue_title_template !== issueTitle) {
    args.push("--issue-title-template", issueTitle);
    notes.push(`issue title: ${preview(found.issue_title_template)} → ${preview(issueTitle)}`);
  }
  if (args.length === 0) return;
  change(
    KIND,
    automation.id,
    `~ ${automation.title} ${notes.join(", ")}`,
    { op: "autopilot-update", autopilot: found.id, args },
    diff,
  );
};

/**
 * Pairs the wanted schedules with the live schedule triggers in order. Webhook and API triggers,
 * and whether a trigger is enabled, are a person's.
 */
const planTriggers = (
  automation: RenderedAutomation,
  found: LiveAutopilot,
  change: Emit["change"],
): void => {
  const { id, title } = automation;
  const scheduled = found.triggers.filter((trigger) => trigger.kind === SCHEDULE);
  automation.schedules.forEach((schedule, index) => {
    const trigger: LiveTrigger | undefined = scheduled[index];
    if (!trigger) {
      change(KIND, id, `+ ${title} schedule: ${describe(schedule)}`, {
        op: "trigger-add",
        autopilot: found.id,
        schedule,
      });
      return;
    }
    const args: string[] = [];
    if (trigger.cron_expression !== schedule.cron) args.push("--cron", schedule.cron);
    if (trigger.timezone !== schedule.timezone) args.push("--timezone", schedule.timezone);
    if (args.length === 0) return;
    // A cron change never switches a disabled trigger back on.
    if (!trigger.enabled) args.push("--enabled=false");
    change(
      KIND,
      id,
      `~ ${title} schedule: ${describe({ cron: trigger.cron_expression, timezone: trigger.timezone })} → ${describe(schedule)}`,
      { op: "trigger-update", autopilot: found.id, trigger: trigger.id, args },
    );
  });
  for (const trigger of scheduled.slice(automation.schedules.length)) {
    change(
      KIND,
      id,
      `- ${title} schedule: ${describe({ cron: trigger.cron_expression, timezone: trigger.timezone })}`,
      { op: "trigger-delete", autopilot: found.id, trigger: trigger.id },
    );
  }
};

const describe = (schedule: Schedule): string => `${schedule.cron} (${schedule.timezone})`;

/** The `multica autopilot create` arguments for a new autopilot, before `--output json`. */
export const createArgs = (
  operation: Extract<AutopilotOperation, { op: "autopilot-create" }>,
): string[] => [
  "autopilot",
  "create",
  "--title",
  operation.title,
  "--description",
  operation.description,
  ...assigneeArgs(operation.assignee),
  "--mode",
  operation.mode,
  ...(operation.issueTitle === undefined ? [] : ["--issue-title-template", operation.issueTitle]),
];

/** The `multica autopilot trigger-add` arguments for one schedule, before `--output json`. */
export const triggerAddArgs = (autopilot: string, schedule: Schedule): string[] => [
  "autopilot",
  "trigger-add",
  autopilot,
  "--kind",
  SCHEDULE,
  "--cron",
  schedule.cron,
  "--timezone",
  schedule.timezone,
];
