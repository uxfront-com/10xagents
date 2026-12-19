import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Change, RenderedSetup } from "10xagents";
import { describe, expect, it } from "vitest";

import { createConnector } from "../src/index.ts";
import { botsFolderOf, pull } from "../src/pull.ts";
import { soulOf, starterSoul } from "./fake-orca.ts";
import { botsFolder, cli, plan, starterSetup, sync, tempDir, writeFiles } from "./helpers.ts";

/** A rendered setup with one agent, enough for `plan` and `apply`. */
const oneAgent = (name: string, instructions: string): RenderedSetup => ({
  target: {
    id: "t",
    workspace: "t",
    connector: "orca",
    workflows: [],
    agents: [],
    vars: {},
    squads: {},
    overrides: {},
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
});

/** The changes `plan` gives for one agent against `root`, ready for `apply`. */
const planned = async (root: string, name: string, prompt: string): Promise<Change[]> => {
  const orca = createConnector({ home: tempDir() });
  const live = await orca.pull(oneAgent(name, prompt).target, { profile: root });
  return (await orca.plan(oneAgent(name, prompt), live)).filter((change) => !change.note);
};

describe("finding the bots folder", () => {
  it("takes --profile, else ~/.orca/bots", () => {
    expect(botsFolderOf("/given", "/home/sam")).toBe("/given");
    expect(botsFolderOf(undefined, "/home/sam")).toBe(join("/home/sam", ".orca", "bots"));
  });

  it("says where it looked when there's no bots folder", async () => {
    const home = tempDir();
    await expect(pull({}, home)).rejects.toThrow(
      `No Orca bots folder at ${join(home, ".orca", "bots")}: open Orca and create a bot, or pass --profile with the bots folder`,
    );
  });

  it("refuses a file where the bots folder should be", async () => {
    const file = join(tempDir(), "bots");
    writeFileSync(file, "");
    await expect(pull({ profile: file }, tempDir())).rejects.toThrow("No Orca bots folder at");
  });

  it("reads only the folders that hold a bot", async () => {
    const root = botsFolder([{ name: "Lead", id: "b1" }]);
    writeFiles(root, {
      "group-team/notes.md": "A group's folder, with no bot.json.\n",
      "broken/bot.json": "{ not json",
      "nameless/bot.json": JSON.stringify({ id: "b2" }),
      "list/bot.json": JSON.stringify([1, 2]),
      "stray.txt": "A file.\n",
    });

    const live = await pull({ profile: root }, tempDir());

    expect(live.bots).toEqual([
      { id: "b1", name: "Lead", home: join(root, "lead"), soul: starterSoul("Lead") },
    ]);
    expect(live.name).toBe(`the Orca bots folder ${root}`);
  });
});

describe("plan", () => {
  it("asks a person to act on two bots with one name, and leaves bots the target doesn't name", async () => {
    const dir = starterSetup();
    const profile = botsFolder([
      { name: "Lead" },
      { name: "lead", folder: "lead-2" },
      { name: "Builder" },
      { name: "Reviewer" },
      { name: "Someone else" },
    ]);

    const run = await sync(dir, profile);

    expect(run.code).toBe(1);
    expect(run.out).toContain("! Lead: 2 Orca bots have this name; rename or delete all but one");
    expect(soulOf(profile, "lead")).toBe(starterSoul("Lead"));
    expect(soulOf(profile, "lead-2")).toBe(starterSoul("lead"));
    expect(soulOf(profile, "someone-else")).toBe(starterSoul("Someone else"));
    expect(soulOf(profile, "builder")).toContain("Owner");
  });

  it("refuses a live state from another connector", async () => {
    const orca = createConnector({ home: tempDir() });
    await expect(orca.plan(oneAgent("Lead", "x"), { connector: "loop" })).rejects.toThrow(
      "not an Orca connector's live state",
    );
  });
});

describe("apply", () => {
  it("refuses to write over a SOUL.md that changed since the plan", async () => {
    const root = botsFolder([{ name: "Lead" }]);
    const changes = await planned(root, "Lead", "Lead the work.");
    writeFileSync(join(root, "lead", "SOUL.md"), "# Lead\n\nEdited in Orca meanwhile.\n");

    const result = await createConnector().apply(changes);

    expect(result?.failed.map((failure) => failure.message)).toEqual([
      `${join(root, "lead", "SOUL.md")} changed since the plan: run plan again`,
    ]);
    expect(soulOf(root, "lead")).toBe("# Lead\n\nEdited in Orca meanwhile.\n");
  });

  it("refuses a home that holds another bot since the plan", async () => {
    const root = botsFolder([{ name: "Lead", id: "b1" }]);
    const changes = await planned(root, "Lead", "Lead the work.");
    writeFileSync(
      join(root, "lead", "bot.json"),
      JSON.stringify({ id: "b9", name: "Lead", agent: "claude" }),
    );

    const result = await createConnector().apply(changes);

    expect(result?.failed.map((failure) => failure.message)).toEqual([
      `${join(root, "lead")} no longer holds the bot Lead: run plan again`,
    ]);
    expect(soulOf(root, "lead")).toBe(starterSoul("Lead"));
  });

  it("writes one change when another fails, and leaves no temporary file", async () => {
    const root = botsFolder([{ name: "Lead" }, { name: "Builder" }]);
    const changes = [
      ...(await planned(root, "Lead", "Lead the work.")),
      ...(await planned(root, "Builder", "Build it.")),
    ];
    writeFileSync(join(root, "lead", "SOUL.md"), "Changed.\n");

    const result = await createConnector().apply(changes);

    expect(result?.failed).toHaveLength(1);
    expect(soulOf(root, "builder")).toBe("Build it.\n");
    expect(soulOf(root, "lead")).toBe("Changed.\n");
    expect(readdirSync(join(root, "builder")).toSorted()).toEqual([
      "AGENTS.md",
      "CLAUDE.md",
      "MEMORY.md",
      "SOUL.md",
      "bot.json",
      "memory",
    ]);
  });

  it("names the file it can't read", async () => {
    const root = botsFolder([{ name: "Lead" }]);
    const changes = await planned(root, "Lead", "Lead the work.");
    rmSync(join(root, "lead", "SOUL.md"));
    mkdirSync(join(root, "lead", "SOUL.md"));

    const result = await createConnector().apply(changes);

    expect(result?.failed.map((failure) => failure.message)).toEqual([
      `can't read ${join(root, "lead", "SOUL.md")}: EISDIR: illegal operation on a directory, read`,
    ]);
  });

  it("refuses a change it didn't plan", async () => {
    const change: Change = { kind: "agent", id: "a", summary: "~ x", data: { op: "drop" } };
    const result = await createConnector().apply([change]);
    expect(result?.failed.map((failure) => failure.message)).toEqual([
      "not a change the Orca connector planned",
    ]);
  });
});

describe("validate", () => {
  it("reports a name Orca would refuse", async () => {
    const dir = starterSetup();
    const lead = join(dir, "agents", "lead.yaml");
    writeFileSync(
      lead,
      readFileSync(lead, "utf8").replace(/^name: Lead$/m, `name: ${"x".repeat(65)}`),
    );

    const run = await plan(dir, botsFolder([]));

    expect(run.code).toBe(1);
    expect(run.err).toContain("agents.lead.name: is 65 characters, over Orca's 64");
  });

  it("reports two agents whose names differ only in case, before anything reaches Orca", async () => {
    const dir = starterSetup();
    const reviewer = join(dir, "agents", "reviewer.yaml");
    writeFileSync(
      reviewer,
      readFileSync(reviewer, "utf8").replace(/^name: .*$/m, "name: ' builder '"),
    );
    const profile = botsFolder([{ name: "Lead" }, { name: "Builder" }]);

    const run = await sync(dir, profile);

    expect(run.code).toBe(1);
    expect(run.err).toContain(
      "agents.reviewer.name: is also agents.builder's name, and Orca matches bots by name in any case: give each agent its own",
    );
    expect(soulOf(profile, "builder")).toBe(starterSoul("Builder"));
  });

  it("checks names before it reads the bots folder", async () => {
    const dir = starterSetup();
    const lead = join(dir, "agents", "lead.yaml");
    writeFileSync(lead, readFileSync(lead, "utf8").replace(/^name: Lead$/m, "name: '  '"));

    const run = await cli(dir, ["plan", "--dir", ".", "--target", "orca"]);

    expect(run.code).toBe(1);
    expect(run.err).toContain("agents.lead.name: is empty, and Orca needs a bot name");
    expect(run.err).not.toContain("No Orca bots folder");
  });
});
