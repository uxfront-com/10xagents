// Makes each planned change: the agent's prompt written into its bot's SOUL.md, whole or not at all.

import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { ApplyResult, Change } from "10xagents";

import type { ChangeData } from "./plan.ts";
import { readBotFile, SOUL_FILE } from "./pull.ts";

const isData = (data: unknown): data is ChangeData =>
  !!data &&
  typeof data === "object" &&
  "op" in data &&
  data.op === "soul" &&
  "bot" in data &&
  "soul" in data;

/** `file`'s text, or `null` when it's missing. */
const readSoul = (file: string): string | null => {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw new Error(
      `can't read ${file}: ${error instanceof Error ? error.message : String(error)}`,
      {
        cause: error,
      },
    );
  }
};

/** Writes `text` to `file` through a temporary file beside it, so a reader never sees half of it. */
const replaceFile = (file: string, text: string): void => {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, text, { flag: "wx" });
    renameSync(temporary, file);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
};

const run = (data: unknown): void => {
  if (!isData(data)) throw new Error("not a change the Orca connector planned");
  const { bot, soul } = data;
  // The plan was read earlier, so the home and its soul are checked again before the write.
  if (readBotFile(bot.home)?.id !== bot.id) {
    throw new Error(`${bot.home} no longer holds the bot ${bot.name}: run plan again`);
  }
  const file = join(bot.home, SOUL_FILE);
  if (readSoul(file) !== bot.soul)
    throw new Error(`${file} changed since the plan: run plan again`);
  replaceFile(file, `${soul}\n`);
};

/** Makes each change on its own, so one that fails doesn't stop the others. Never deletes a bot. */
export const applyChanges = (changes: Change[]): Promise<ApplyResult> => {
  const failed: ApplyResult["failed"] = [];
  for (const change of changes) {
    try {
      run(change.data);
    } catch (error) {
      failed.push({ change, message: error instanceof Error ? error.message : String(error) });
    }
  }
  return Promise.resolve({ failed });
};
