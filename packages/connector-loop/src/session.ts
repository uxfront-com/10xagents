// Finds n8n Loop's data folder and the account it's signed in to, the way `loop` does.

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import type { Row } from "./row.ts";
import { isRow } from "./row.ts";

/** Where the connector looks for Loop's data folder and session. */
export interface Surroundings {
  env: Record<string, string | undefined>;
  home: string;
  platform: NodeJS.Platform;
}

/** The account a data folder is signed in to. */
export interface Session {
  /** The data folder the session was read from. */
  dataDir: string;
  serverUrl: string;
  token: string;
  /** Who signed in, when the session says. */
  email?: string;
}

/** The session `loop login` writes. */
const CLI_SESSION = "cli-session.json";
/** The desktop app's session, whose `plain` copy is readable once its first sync is done. */
const APP_SESSION = "account-session.json";

/**
 * The data folder: `profile`, else `LOOP_DATA_DIR`, else the desktop app's folder for the
 * platform, as Loop's own `resolveDataDir` finds it.
 */
export const dataDirOf = (profile: string | undefined, { env, home, platform }: Surroundings) => {
  const given = profile ?? env.LOOP_DATA_DIR;
  if (given) return resolve(given);
  if (platform === "linux") {
    return join(env.XDG_DATA_HOME || join(home, ".local", "share"), "n8n-loop");
  }
  if (platform === "win32") {
    return join(env.APPDATA || join(home, "AppData", "Roaming"), "n8n Loop");
  }
  const appData = join(home, "Library", "Application Support");
  const dir = join(appData, "n8n Loop");
  // The app's folder before its rename, where it couldn't be moved.
  const legacy = join(appData, "Rokura");
  return !existsSync(dir) && existsSync(legacy) ? legacy : dir;
};

/** The JSON object in `file`, or nothing when it's missing or unreadable, as Loop reads it. */
const readRow = (file: string): Row | undefined => {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    return isRow(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
};

const usable = (dataDir: string, row: Row | undefined): Session | undefined => {
  const { serverUrl, token, email } = row ?? {};
  if (typeof serverUrl !== "string" || !serverUrl || typeof token !== "string" || !token) {
    return undefined;
  }
  return { dataDir, serverUrl, token, ...(typeof email === "string" && email ? { email } : {}) };
};

/**
 * The account `dataDir` is signed in to: the app's readable session once it has synced, else the
 * one `loop login` wrote, as Loop's own `signedInAccount` picks it. Throws when there's none.
 */
export const readSession = (dataDir: string): Session => {
  const app = readRow(join(dataDir, APP_SESSION))?.plain;
  const plain = isRow(app) ? app : undefined;
  const session =
    (plain?.synced === true ? usable(dataDir, plain) : undefined) ??
    usable(dataDir, readRow(join(dataDir, CLI_SESSION)));
  if (!session) throw new Error(`Not signed in to n8n Loop in ${dataDir}: run loop login`);
  return session;
};
