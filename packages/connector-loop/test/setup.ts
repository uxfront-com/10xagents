// Runs before every test file: points every place a Loop session could be at an empty folder, so
// a test that forgets `--profile` finds no session and fails with "Not signed in".

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll } from "vitest";

/** Every variable that decides where Loop's data folder or the home folder is. */
const DATA_DIR_VARIABLES = [
  "LOOP_DATA_DIR",
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "XDG_DATA_HOME",
] as const;

const empty = mkdtempSync(join(tmpdir(), "10xagents-loop-empty-"));
for (const name of DATA_DIR_VARIABLES) process.env[name] = empty;

afterAll(() => rmSync(empty, { recursive: true, force: true }));
