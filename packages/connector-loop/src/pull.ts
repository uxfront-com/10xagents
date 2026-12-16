// Reads the live state from n8n Loop: the signed-in account and its bots.

import type { PullOptions } from "10xagents";

import type { Account } from "./client.ts";
import { callLoop } from "./client.ts";
import { isRow } from "./row.ts";
import type { Surroundings } from "./session.ts";
import { dataDirOf, readSession } from "./session.ts";

/**
 * A bot as Loop stores it. The connector reads `id`, `name` and `job`, and keeps every other field
 * as it came, since an update sends the bot back whole.
 */
export type LiveBot = Record<string, unknown> & { id: string; name: string; job: string };

/** The n8n Loop connector's live state. */
export interface LoopLive {
  [key: string]: unknown;
  connector: "loop";
  account: Account;
  /** The account's name for the person confirming changes: its email, else the server's host. */
  name: string;
  /** The workspace `--workspace` asked for, which Loop has no place for. */
  workspace?: string;
  bots: LiveBot[];
}

const isBot = (value: unknown): value is LiveBot =>
  isRow(value) &&
  typeof value.id === "string" &&
  typeof value.name === "string" &&
  typeof value.job === "string";

/** The bots in `listBots`'s value. */
const botsOf = (value: unknown): LiveBot[] => {
  const bots = isRow(value) ? value.bots : undefined;
  if (!Array.isArray(bots) || !bots.every(isBot)) {
    throw new Error("n8n Loop listBots: expected { bots } with an id, name and job for each bot");
  }
  return bots;
};

const hostOf = (serverUrl: string): string => {
  try {
    return new URL(serverUrl).host;
  } catch {
    return serverUrl;
  }
};

/** Reads the account `options.profile` names, or the one `loop` would use, and its bots. */
export const pull = async (options: PullOptions, surroundings: Surroundings): Promise<LoopLive> => {
  const session = readSession(dataDirOf(options.profile, surroundings));
  const account: Account = {
    dataDir: session.dataDir,
    serverUrl: session.serverUrl,
    token: session.token,
  };
  const bots = botsOf(await callLoop(account, "listBots", []));
  return {
    connector: "loop",
    account,
    name: session.email ?? hostOf(session.serverUrl),
    ...(options.workspace === undefined ? {} : { workspace: options.workspace }),
    bots,
  };
};
