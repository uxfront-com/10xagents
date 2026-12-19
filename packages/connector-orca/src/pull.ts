// Reads the live state from Orca: the bots in its bots folder, each with its id, name and soul.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import type { PullOptions } from "10xagents";

/** A bot as its home folder shows it: `bot.json`'s id and name, and `SOUL.md`. */
export interface LiveBot {
  id: string;
  name: string;
  /** The bot's home folder. */
  home: string;
  /** `SOUL.md`'s text, or `null` when the home has none. */
  soul: string | null;
}

/** The Orca connector's live state. */
export interface OrcaLive {
  [key: string]: unknown;
  connector: "orca";
  /** The bots folder `pull` read. */
  botsFolder: string;
  /** The folder's name for the person confirming changes to it. */
  name: string;
  /** The workspace `--workspace` asked for, which Orca has no place for. */
  workspace?: string;
  bots: LiveBot[];
}

/** The file Orca writes in each bot's home, naming the bot. */
export const BOT_FILE = "bot.json";
/** The file that holds who a bot is. Orca reads it when a chat starts and never rewrites it. */
export const SOUL_FILE = "SOUL.md";

/** The bots folder: `profile`, else `~/.orca/bots`, where Orca keeps bots on a standard profile. */
export const botsFolderOf = (profile: string | undefined, home: string): string =>
  profile ? resolve(profile) : join(home, ".orca", "bots");

/** The text of `file`, or `null` when it's missing or unreadable. */
const readText = (file: string): string | null => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

/** The id and name in `home`'s `bot.json`, or nothing when the folder isn't a bot's home. */
export const readBotFile = (home: string): { id: string; name: string } | undefined => {
  const text = readText(join(home, BOT_FILE));
  if (text === null) return undefined;
  let record: unknown;
  try {
    record = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!record || typeof record !== "object" || Array.isArray(record)) return undefined;
  const id: unknown = "id" in record ? record.id : undefined;
  const name: unknown = "name" in record ? record.name : undefined;
  return typeof id === "string" && typeof name === "string" ? { id, name } : undefined;
};

const isFolder = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/** Reads the bots folder `options.profile` names, or Orca's own, and every bot in it. */
export const pull = (options: PullOptions, home: string): Promise<OrcaLive> => {
  const botsFolder = botsFolderOf(options.profile, home);
  if (!isFolder(botsFolder)) {
    return Promise.reject(
      new Error(
        `No Orca bots folder at ${botsFolder}: open Orca and create a bot, or pass --profile with the bots folder`,
      ),
    );
  }
  const bots: LiveBot[] = [];
  for (const entry of readdirSync(botsFolder, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const botHome = join(botsFolder, entry.name);
    // Folders without a bot's `bot.json`, like a group's, aren't bots.
    const bot = readBotFile(botHome);
    if (bot) bots.push({ ...bot, home: botHome, soul: readText(join(botHome, SOUL_FILE)) });
  }
  return Promise.resolve({
    connector: "orca",
    botsFolder,
    name: `the Orca bots folder ${botsFolder}`,
    ...(options.workspace === undefined ? {} : { workspace: options.workspace }),
    bots,
  });
};
