// Compares a rendered setup with the account's bots: each agent becomes a bot with its name and
// prompt, and every feature Loop can't hold becomes a note.

import type { Change, RenderedSetup } from "10xagents";
import { structuredPatch } from "diff";

import type { Account } from "./client.ts";
import type { LiveBot, LoopLive } from "./pull.ts";

/** What `apply` does for one change, with the account it goes to. */
export type ChangeData =
  | { op: "create"; account: Account; name: string; job: string }
  | { op: "update"; account: Account; bot: LiveBot; job: string };

/** "skill review", "skills review and ship". */
const listed = (one: string, many: string, names: readonly string[]): string => {
  const last = names.at(-1) ?? "";
  return names.length === 1
    ? `${one} ${last}`
    : `${many} ${names.slice(0, -1).join(", ")} and ${last}`;
};

/** "isn't" for one name, "aren't" for more. */
const isnt = (names: readonly string[]): string => (names.length === 1 ? "isn't" : "aren't");

const unique = (values: readonly string[]): string[] => [...new Set(values)];

/** The unified diff from `live` to `setup`, without file headers. */
const textDiff = (live: string, setup: string): { lines: number; diff: string } => {
  const patch = structuredPatch("live", "setup", `${live}\n`, `${setup}\n`, "", "", {
    context: 3,
  });
  let added = 0;
  let removed = 0;
  const out: string[] = [];
  for (const hunk of patch.hunks) {
    out.push(`@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`);
    for (const line of hunk.lines) {
      if (line.startsWith("+")) added++;
      else if (line.startsWith("-")) removed++;
      out.push(line);
    }
  }
  return { lines: Math.max(added, removed), diff: out.join("\n") };
};

/** The notes for what the target uses and Loop can't hold. */
const featureNotes = (rendered: RenderedSetup, live: LoopLive): Change[] => {
  const notes: Change[] = [];
  const note = (kind: string, id: string, summary: string) =>
    notes.push({ kind, id, summary: `· ${summary}`, note: true });
  const { agents, target } = rendered;

  const skills = unique([
    ...rendered.skills.map((skill) => skill.name),
    ...agents.flatMap((agent) => agent.skills),
  ]);
  if (skills.length > 0) {
    note(
      "skill",
      skills.join(","),
      `Loop has no skills: ${listed("skill", "skills", skills)} ${isnt(skills)} synced`,
    );
  }
  const squads = rendered.squads.map((squad) => squad.id);
  if (squads.length > 0) {
    note(
      "squad",
      squads.join(","),
      `Loop has no squads: ${listed("squad", "squads", squads)} ${isnt(squads)} synced`,
    );
  }
  const workflows = rendered.workflows.map((workflow) => workflow.id);
  if (workflows.length > 0) {
    note(
      "workflow",
      workflows.join(","),
      `Loop has no workflows: ${listed("workflow", "workflows", workflows)} ${isnt(workflows)} synced`,
    );
  }
  const models = unique(agents.map((agent) => agent.model.id));
  if (models.length > 0) {
    note(
      "model",
      models.join(","),
      `Loop names models by its own ids: ${listed("model", "models", models)} ${isnt(models)} synced, and each bot keeps the model Loop gives it`,
    );
  }
  if (agents.some((agent) => agent.description.trim())) {
    note("description", "agents", "Loop has no descriptions: agent descriptions aren't synced");
  }
  const concurrent = agents.filter((agent) => agent.concurrency > 1).map((agent) => agent.name);
  if (concurrent.length > 0) {
    note(
      "concurrency",
      "agents",
      `Loop has no concurrency setting: concurrency for ${listed("agent", "agents", concurrent)} isn't synced`,
    );
  }
  const runtimes = unique(agents.flatMap((agent) => (agent.runtime ? [agent.runtime] : [])));
  if (runtimes.length > 0) {
    note(
      "runtime",
      runtimes.join(","),
      `Loop has no runtimes: ${listed("runtime", "runtimes", runtimes)} ${isnt(runtimes)} used`,
    );
  }
  // A Loop account has one set of bots, so a named workspace can't pick another.
  const workspaces = unique([
    ...(target.workspace === target.id ? [] : [target.workspace]),
    ...(live.workspace === undefined ? [] : [live.workspace]),
  ]);
  if (workspaces.length > 0) {
    note(
      "workspace",
      workspaces.join(","),
      `Loop has no workspaces: ${listed("workspace", "workspaces", workspaces)} ${isnt(workspaces)} used, and this target syncs into the signed-in account`,
    );
  }
  return notes;
};

/** Every change that gives each agent of `rendered` a bot with its name and prompt. */
export const planChanges = (rendered: RenderedSetup, live: LoopLive): Change[] => {
  const changes: Change[] = [];
  for (const agent of rendered.agents) {
    const name = agent.name.trim();
    const job = agent.instructions.trim();
    const found = live.bots.filter((bot) => bot.name.trim() === name);
    const [bot] = found;
    if (found.length > 1) {
      changes.push({
        kind: "agent",
        id: agent.id,
        summary: `! ${name}: ${found.length} bots have this name in Loop; rename or delete all but one`,
        manual: true,
      });
    } else if (!bot) {
      const data: ChangeData = { op: "create", account: live.account, name, job };
      changes.push({ kind: "agent", id: agent.id, summary: `+ ${name} (new bot)`, data });
    } else if (bot.job.trim() !== job) {
      const { lines, diff } = textDiff(bot.job.trim(), job);
      const data: ChangeData = { op: "update", account: live.account, bot, job };
      changes.push({
        kind: "agent",
        id: agent.id,
        summary: `~ ${name}: job (${lines} ${lines === 1 ? "line differs" : "lines differ"})`,
        diff,
        data,
      });
    }
  }
  return [...featureNotes(rendered, live), ...changes];
};
