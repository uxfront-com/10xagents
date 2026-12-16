// Makes each planned change with `saveBot`: a new bot, or the live bot sent back with a new job.

import type { ApplyResult, Change } from "10xagents";

import { callLoop } from "./client.ts";
import type { ChangeData } from "./plan.ts";
import type { LiveBot } from "./pull.ts";
import type { Row } from "./row.ts";
import { isRow } from "./row.ts";

/** What a new bot starts with: no connected apps or routines, and asking before it changes things. */
const NEW_BOT = { mcpServers: [], policy: "ask", routines: [] } as const;

/**
 * The fields of a stored bot that aren't part of its input. `icon`, `face`, `shape` and `model`
 * are left out too, since Loop keeps each one a save leaves out.
 */
const NOT_INPUT = [
  "id",
  "projectId",
  "threadId",
  "createdAt",
  "updatedAt",
  "icon",
  "face",
  "shape",
  "model",
];

/** A routine's input fields. Its `id` keeps its schedule and history. */
const ROUTINE_INPUT = ["id", "prompt", "schedule", "enabled"];
/** A trigger's input fields. Its `id` keeps its history. */
const TRIGGER_INPUT = ["id", "when", "prompt", "enabled", "gather"];

const pick = (value: unknown, keys: readonly string[]): Row => {
  const row = isRow(value) ? value : {};
  return Object.fromEntries(
    keys.filter((key) => row[key] !== undefined).map((key) => [key, row[key]]),
  );
};

/**
 * The input that saves `bot` with only its job changed. A save replaces the whole bot, and drops
 * what it isn't sent, like its rules, folders and access, so every other field goes back as it is.
 */
export const updateInput = (bot: LiveBot, job: string): Record<string, unknown> => {
  const input: Record<string, unknown> = Object.fromEntries(
    Object.entries(bot).filter(([key]) => !NOT_INPUT.includes(key)),
  );
  input.job = job;
  const { routines, triggers } = bot;
  input.routines = Array.isArray(routines)
    ? routines.map((routine) => pick(routine, ROUTINE_INPUT))
    : [];
  if (Array.isArray(triggers))
    input.triggers = triggers.map((trigger) => pick(trigger, TRIGGER_INPUT));
  return input;
};

const isData = (data: unknown): data is ChangeData =>
  !!data &&
  typeof data === "object" &&
  "op" in data &&
  (data.op === "create" || data.op === "update") &&
  "account" in data;

const run = async (data: unknown): Promise<void> => {
  if (!isData(data)) throw new Error("not a change the n8n Loop connector planned");
  if (data.op === "create") {
    await callLoop(data.account, "saveBot", [null, { name: data.name, job: data.job, ...NEW_BOT }]);
  } else {
    await callLoop(data.account, "saveBot", [data.bot.id, updateInput(data.bot, data.job)]);
  }
};

/** Makes each change on its own, so one Loop refuses doesn't stop the others. Never deletes a bot. */
export const applyChanges = async (changes: Change[]): Promise<ApplyResult> => {
  const failed: ApplyResult["failed"] = [];
  for (const change of changes) {
    try {
      await run(change.data);
    } catch (error) {
      failed.push({ change, message: error instanceof Error ? error.message : String(error) });
    }
  }
  return { failed };
};
