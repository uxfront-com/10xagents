// Compares a rendered setup with the bots in Orca's bots folder: each agent's prompt becomes its
// bot's SOUL.md, a missing bot is for a person to create, and every feature Orca can't hold becomes a
// note.

import type { Change, RenderedSetup } from "10xagents";
import { structuredPatch } from "diff";

import type { LiveBot, OrcaLive } from "./pull.ts";

/** What `apply` does for one change: write `soul` into `bot`'s home, if its soul is still `bot.soul`. */
export interface ChangeData {
  op: "soul";
  bot: LiveBot;
  soul: string;
}

/** The key a bot or an agent is matched by: its name, trimmed, in lower case. */
export const nameKey = (name: string): string => name.trim().toLowerCase();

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

/** The notes for what the target uses and Orca can't hold. */
const featureNotes = (rendered: RenderedSetup, live: OrcaLive): Change[] => {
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
      `The connector doesn't sync skills yet: ${listed("skill", "skills", skills)} ${isnt(skills)} synced`,
    );
  }
  const squads = rendered.squads.map((squad) => squad.id);
  if (squads.length > 0) {
    note(
      "squad",
      squads.join(","),
      `Orca has no squads a connector can write: ${listed("squad", "squads", squads)} ${isnt(squads)} synced`,
    );
  }
  const workflows = rendered.workflows.map((workflow) => workflow.id);
  if (workflows.length > 0) {
    note(
      "workflow",
      workflows.join(","),
      `Orca has no columns to move work through: ${listed("workflow", "workflows", workflows)} ${isnt(workflows)} synced`,
    );
  }
  const models = unique(agents.map((agent) => agent.model.id));
  if (models.length > 0) {
    note(
      "model",
      models.join(","),
      `Orca sets a bot's agent and model in its own window: ${listed("model", "models", models)} ${isnt(models)} synced`,
    );
  }
  if (agents.some((agent) => agent.description.trim())) {
    note(
      "description",
      "agents",
      "Orca reads a bot's description from its SOUL.md: agent descriptions aren't synced on their own",
    );
  }
  const concurrent = agents.filter((agent) => agent.concurrency > 1).map((agent) => agent.name);
  if (concurrent.length > 0) {
    note(
      "concurrency",
      "agents",
      `Orca has no concurrency setting: concurrency for ${listed("agent", "agents", concurrent)} isn't synced`,
    );
  }
  const runtimes = unique(agents.flatMap((agent) => (agent.runtime ? [agent.runtime] : [])));
  if (runtimes.length > 0) {
    note(
      "runtime",
      runtimes.join(","),
      `Orca has no runtimes: ${listed("runtime", "runtimes", runtimes)} ${isnt(runtimes)} used`,
    );
  }
  // A bots folder holds one set of bots, so a named workspace can't pick another.
  const workspaces = unique([
    ...(target.workspace === target.id ? [] : [target.workspace]),
    ...(live.workspace === undefined ? [] : [live.workspace]),
  ]);
  if (workspaces.length > 0) {
    note(
      "workspace",
      workspaces.join(","),
      `Orca has no workspaces: ${listed("workspace", "workspaces", workspaces)} ${isnt(workspaces)} used, and this target syncs into the bots folder`,
    );
  }
  return notes;
};

/** Every change that gives each agent's bot the agent's prompt as its SOUL.md. */
export const planChanges = (rendered: RenderedSetup, live: OrcaLive): Change[] => {
  const changes: Change[] = [];
  for (const agent of rendered.agents) {
    const name = agent.name.trim();
    const soul = agent.instructions.trim();
    const found = live.bots.filter((bot) => nameKey(bot.name) === nameKey(name));
    const [bot] = found;
    if (found.length > 1) {
      changes.push({
        kind: "agent",
        id: agent.id,
        summary: `! ${name}: ${found.length} Orca bots have this name; rename or delete all but one`,
        manual: true,
      });
    } else if (!bot) {
      // Orca refuses to create a bot from outside its window, so a person makes it there.
      changes.push({
        kind: "agent",
        id: agent.id,
        summary: `! ${name}: no Orca bot has this name; create it in Orca's sidebar, then sync again`,
        manual: true,
      });
    } else if ((bot.soul ?? "").trim() !== soul) {
      const { lines, diff } = textDiff((bot.soul ?? "").trim(), soul);
      const data: ChangeData = { op: "soul", bot, soul };
      changes.push({
        kind: "agent",
        id: agent.id,
        summary: `~ ${name}: prompt (${lines} ${lines === 1 ? "line differs" : "lines differ"})`,
        diff,
        data,
      });
    }
  }
  return [...featureNotes(rendered, live), ...changes];
};
