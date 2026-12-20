// A copy of the starter setup with an `orca` target, a fake Orca bots folder, and `runCli` with the
// Orca connector.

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
import type { Change, Connector, RenderedSetup } from "10xagents";
import { afterEach, vi } from "vitest";

import { createConnector } from "../src/index.ts";
import type { FakeBot } from "./fake-orca.ts";
import { writeBots } from "./fake-orca.ts";

const STARTER = join(import.meta.dirname, "..", "..", "..", "setups", "starter");

/** The starter target's agents, as Orca bot names. */
export const AGENTS = ["Lead", "Builder", "Reviewer"];

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

/** A fresh temporary directory, removed after the test, with its real path. */
export const tempDir = (): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "10xagents-orca-")));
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

/** The starter setup with a target `orca`, the example target on the `orca` connector. */
export const starterSetup = (extra: Record<string, string> = {}): string => {
  const dir = tempDir();
  cpSync(STARTER, dir, { recursive: true });
  const example = readFileSync(join(dir, "targets", "example", "target.yaml"), "utf8");
  return writeFiles(dir, {
    "targets/orca/target.yaml": example
      .replace(/^id: example$/m, "id: orca")
      .replace(/^connector: multica$/m, "connector: orca"),
    ...extra,
  });
};

/** A fake Orca bots folder holding `bots`. */
export const botsFolder = (bots: readonly FakeBot[]): string => writeBots(tempDir(), bots);

/** A connector that sees only a temporary home folder. */
export const testConnector = (): Connector => createConnector({ home: tempDir() });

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
    findConnectors: () => ["orca"],
    collectors: () => [],
    ask: undefined,
  });
  vi.restoreAllMocks();
  const code = Number(process.exitCode ?? 0);
  process.exitCode = undefined;
  return { code, out, err };
};

/** `plan` of the `orca` target against the bots folder `profile`. */
export const plan = (dir: string, profile: string, ...rest: string[]): Promise<Run> =>
  cli(dir, ["plan", "--dir", ".", "--target", "orca", "--profile", profile, ...rest]);

/** `sync --yes` of the `orca` target into the bots folder `profile`. */
export const sync = (dir: string, profile: string): Promise<Run> =>
  cli(dir, ["sync", "--dir", ".", "--target", "orca", "--profile", profile, "--yes"]);

/** A rendered setup with one agent, enough for `plan` and `apply`. */
export const oneAgent = (name: string, instructions: string): RenderedSetup => ({
  target: {
    id: "t",
    workspace: "t",
    connector: "orca",
    workflows: [],
    agents: [],
    vars: {},
    squads: {},
    overrides: {},
    automations: [],
  },
  agents: [
    {
      id: "a",
      name,
      description: "",
      template: "default",
      model: { id: "m" },
      concurrency: 1,
      skills: [],
      role: "",
      instructions,
    },
  ],
  workflows: [],
  skills: [],
  sharedContext: "",
  squads: [],
  automations: [],
});

/** The changes `plan` gives for one agent against `root`, ready for `apply`. */
export const planned = async (root: string, name: string, prompt: string): Promise<Change[]> => {
  const orca = createConnector({ home: tempDir() });
  const live = await orca.pull(oneAgent(name, prompt).target, { profile: root });
  return (await orca.plan(oneAgent(name, prompt), live)).filter((change) => !change.note);
};
