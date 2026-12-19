// Runs before every test file: points the home folder at an empty one, so a test that forgets
// `--profile` finds no bots folder and fails with "No Orca bots".

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll } from "vitest";

/** Every variable that decides where the home folder is. */
const HOME_VARIABLES = ["HOME", "USERPROFILE"] as const;

const empty = mkdtempSync(join(tmpdir(), "10xagents-orca-empty-"));
for (const name of HOME_VARIABLES) process.env[name] = empty;

afterAll(() => rmSync(empty, { recursive: true, force: true }));
