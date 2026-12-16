// A copy of the starter setup with a `loop` target, a signed-in Loop data folder, and `runCli`
// with the n8n Loop connector.

import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { runCli } from "10xagents";
import type { Connector } from "10xagents";
import { afterEach, vi } from "vitest";

import { createConnector } from "../src/index.ts";
import type { FakeLoop } from "./fake-loop.ts";

const STARTER = join(import.meta.dirname, "..", "..", "..", "setups", "starter");

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

/** A fresh temporary directory, removed after the test, with its real path. */
export const tempDir = (): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "10xagents-loop-")));
  made.push(dir);
  return dir;
};

export const writeFiles = (dir: string, files: Record<string, string>): string => {
  for (const [path, text] of Object.entries(files)) {
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return dir;
};

/** The starter setup with a target `loop`, the example target on the `loop` connector. */
export const starterSetup = (extra: Record<string, string> = {}): string => {
  const dir = tempDir();
  cpSync(STARTER, dir, { recursive: true });
  const example = readFileSync(join(dir, "targets", "example", "target.yaml"), "utf8");
  return writeFiles(dir, {
    "targets/loop/target.yaml": example
      .replace(/^id: example$/m, "id: loop")
      .replace(/^connector: multica$/m, "connector: loop"),
    ...extra,
  });
};

/** A Loop data folder signed in to `fake`, as `loop login` leaves it. */
export const signedIn = (fake: FakeLoop): string =>
  writeFiles(tempDir(), {
    "cli-session.json": JSON.stringify({
      serverUrl: fake.url,
      token: fake.token,
      email: "someone@example.com",
      accountId: "a1",
      sessionId: "s1",
    }),
  });

/** A connector that sees only a temporary home folder and `PATH`. */
export const testConnector = (): Connector =>
  createConnector({ env: { PATH: process.env.PATH }, home: tempDir() });

export interface Run {
  code: number;
  out: string;
  err: string;
}

/** Runs the CLI in `dir` with `connector`, and returns its exit code and output. */
export const cli = async (
  dir: string,
  args: string[],
  connector = testConnector(),
): Promise<Run> => {
  let out = "";
  let err = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    out += String(chunk);
    return true;
  });
  vi.spyOn(console, "error").mockImplementation((...parts: unknown[]) => {
    err += `${parts.map(String).join(" ")}\n`;
  });
  await runCli(args, {
    cwd: () => dir,
    loadConnector: () => Promise.resolve(connector),
    findConnectors: () => ["loop"],
    collectors: () => [],
    ask: undefined,
  });
  vi.restoreAllMocks();
  const code = Number(process.exitCode ?? 0);
  process.exitCode = undefined;
  return { code, out, err };
};
