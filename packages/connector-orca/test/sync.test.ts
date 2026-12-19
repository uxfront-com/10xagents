import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

import { connector } from "../src/index.ts";
import { MEMORY, soulOf, starterSoul } from "./fake-orca.ts";
import { AGENTS, botsFolder, cli, plan, starterSetup, sync } from "./helpers.ts";

/** The starter's three bots, as Orca has them right after they're created in its sidebar. */
const starterBots = () => botsFolder(AGENTS.map((name) => ({ name })));

/** Every variable that decides where the home folder is. Written out here, as in `setup.ts`. */
const HOME_VARIABLES = ["HOME", "USERPROFILE"];

describe("the Orca connector", () => {
  it("plans the starter target against a fake Orca, and writes nothing", async () => {
    const dir = starterSetup();
    const profile = starterBots();

    const run = await plan(dir, profile);

    expect(run.err).toBe("");
    expect(run.code).toBe(0);
    expect(run.out).toContain("3 changes:");
    for (const name of AGENTS)
      expect(run.out).toMatch(new RegExp(`~ ${name}: prompt \\(\\d+ lines differ\\)`));
    for (const name of AGENTS) expect(soulOf(profile, name.toLowerCase())).toBe(starterSoul(name));
  });

  it("sync writes each agent's prompt into its bot's SOUL.md, and nothing else", async () => {
    const dir = starterSetup();
    const profile = starterBots();
    const before = readFileSync(join(profile, "lead", "bot.json"), "utf8");

    const run = await sync(dir, profile);

    expect(run.err).toBe("");
    expect(run.code).toBe(0);
    expect(run.out).toContain(`Applied; the Orca bots folder ${profile} now matches the setup.`);
    for (const name of AGENTS) {
      const soul = soulOf(profile, name.toLowerCase()) ?? "";
      expect(soul.length).toBeGreaterThan(100);
      expect(soul.endsWith("\n")).toBe(true);
      // The global traits go into each bot's soul, since Orca has no context every bot reads.
      expect(soul).toContain("Owner");
      expect(readFileSync(join(profile, name.toLowerCase(), "MEMORY.md"), "utf8")).toBe(MEMORY);
    }
    expect(readFileSync(join(profile, "lead", "bot.json"), "utf8")).toBe(before);
  });

  it("a second sync changes nothing", async () => {
    const dir = starterSetup();
    const profile = starterBots();
    expect((await sync(dir, profile)).code).toBe(0);

    const run = await plan(dir, profile);

    expect(run.code).toBe(0);
    expect(run.out).toContain("Up to date.");
  });

  it("shows the diff from the live soul to the prompt", async () => {
    const dir = starterSetup();
    const profile = starterBots();

    const run = await plan(dir, profile, "--diff");

    expect(run.code).toBe(0);
    expect(run.out).toContain("-Describe Lead here: what it is for");
  });

  it("asks a person to create each missing bot in Orca, and syncs the others", async () => {
    const dir = starterSetup();
    const profile = botsFolder([{ name: "Lead" }, { name: "Builder" }]);

    const run = await sync(dir, profile);

    expect(run.code).toBe(1);
    expect(run.out).toContain(
      "! Reviewer: no Orca bot has this name; create it in Orca's sidebar, then sync again",
    );
    expect(run.out).toContain("Applied; 1 item needs setup first");
    expect(soulOf(profile, "lead")).toContain("Owner");
    expect(soulOf(profile, "builder")).toContain("Owner");
  });

  it("plans nothing but the ! lines when no bot exists yet", async () => {
    const dir = starterSetup();

    const run = await plan(dir, botsFolder([]));

    expect(run.code).toBe(1);
    expect(run.out).toContain("3 items need setup first");
  });

  it("matches a bot by its name, trimmed and in any case", async () => {
    const dir = starterSetup();
    const profile = botsFolder([
      { name: " lead ", folder: "lead" },
      { name: "BUILDER" },
      { name: "Reviewer" },
    ]);

    const run = await sync(dir, profile);

    expect(run.code).toBe(0);
    expect(soulOf(profile, "lead")).toContain("Owner");
    expect(soulOf(profile, "builder")).toContain("Owner");
  });

  it("gives a bot with no SOUL.md one", async () => {
    const dir = starterSetup();
    const profile = botsFolder([
      { name: "Lead", soul: null },
      { name: "Builder" },
      { name: "Reviewer" },
    ]);

    const run = await sync(dir, profile);

    expect(run.code).toBe(0);
    expect(soulOf(profile, "lead")).toContain("Owner");
  });

  it("notes every feature Orca can't hold", async () => {
    const dir = starterSetup({
      "skills/review/SKILL.md": "---\nname: review\n---\n\nReview the work.\n",
    });
    const target = `${dir}/targets/orca/target.yaml`;
    writeFileSync(
      target,
      readFileSync(target, "utf8")
        .replace(/^id: orca$/m, "id: orca\nworkspace: team-a")
        .replace("[lead, builder, reviewer]", "[lead, { id: builder, runtime: laptop }, reviewer]"),
    );

    const run = await plan(dir, starterBots());

    expect(run.err).toBe("");
    expect(run.code).toBe(0);
    const notes = run.out.split("\n").filter((line) => line.trimStart().startsWith("· "));
    expect(notes).toEqual([
      "  · The connector doesn't sync skills yet: skill review isn't synced",
      "  · Orca has no squads a connector can write: squad starter isn't synced",
      "  · Orca has no columns to move work through: workflow request isn't synced",
      "  · Orca sets a bot's agent and model in its own window: model claude-opus-5-5 isn't synced",
      "  · Orca reads a bot's description from its SOUL.md: agent descriptions aren't synced on their own",
      "  · Orca has no concurrency setting: concurrency for agents Builder and Reviewer isn't synced",
      "  · Orca has no runtimes: runtime laptop isn't used",
      "  · Orca has no workspaces: workspace team-a isn't used, and this target syncs into the bots folder",
    ]);
  });

  it("notes the --workspace flag", async () => {
    const dir = starterSetup();

    const run = await plan(dir, starterBots(), "--workspace", "other");

    expect(run.code).toBe(0);
    expect(run.out).toContain("· Orca has no workspaces: workspace other isn't used");
  });

  it("tests reach no real Orca", async () => {
    for (const name of HOME_VARIABLES) {
      const value = process.env[name] ?? "";
      expect(value, name).not.toBe("");
      expect(relative(tmpdir(), value).startsWith(".."), `${name}=${value}`).toBe(false);
    }
    const dir = starterSetup();

    const run = await cli(dir, ["plan", "--dir", ".", "--target", "orca"], connector);

    expect(run.code).toBe(1);
    expect(run.err).toContain("No Orca bots folder at");
  });
});
