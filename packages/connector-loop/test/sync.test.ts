import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { relative } from "node:path";

import { describe, expect, it } from "vitest";

import { connector } from "../src/index.ts";
import type { Bot, Call } from "./fake-loop.ts";
import { startFakeLoop } from "./fake-loop.ts";
import { cli, signedIn, starterSetup } from "./helpers.ts";

const AGENTS = ["Lead", "Builder", "Reviewer"];

/**
 * Every variable that decides where Loop's data folder or the home folder is. Written out here,
 * not imported from `setup.ts`, since importing it would run the setup and hide its absence.
 */
const DATA_DIR_VARIABLES = ["LOOP_DATA_DIR", "HOME", "USERPROFILE", "APPDATA", "XDG_DATA_HOME"];

const saves = (calls: Call[]) => calls.filter((call) => call.name === "saveBot");

describe("the n8n Loop connector", () => {
  it("plans the starter target against a fake Loop", async () => {
    const fake = await startFakeLoop();
    const dir = starterSetup();
    const run = await cli(dir, [
      "plan",
      "--dir",
      ".",
      "--target",
      "loop",
      "--profile",
      signedIn(fake),
    ]);

    expect(run.err).toBe("");
    expect(run.code).toBe(0);
    expect(run.out).toContain("3 changes:");
    expect(run.out).not.toContain("Applied");
    for (const name of AGENTS) expect(run.out).toContain(`+ ${name} (new bot)`);
    expect(fake.calls.map((call) => call.name)).toEqual(["listBots"]);
  });

  it("sync creates each missing bot with its name and prompt", async () => {
    const fake = await startFakeLoop();
    const dir = starterSetup();
    const profile = signedIn(fake);
    // One of the three is there already, with the right prompt from a first sync.
    expect(
      (await cli(dir, ["sync", "--dir", ".", "--target", "loop", "--profile", profile, "--yes"]))
        .code,
    ).toBe(0);
    const lead = fake.bots.find((bot) => bot.name === "Lead");
    fake.bots = lead ? [lead] : [];
    fake.calls = [];

    const run = await cli(dir, [
      "sync",
      "--dir",
      ".",
      "--target",
      "loop",
      "--profile",
      profile,
      "--yes",
    ]);

    expect(run.err).toBe("");
    expect(run.code).toBe(0);
    expect(run.out).toContain("Applied; someone@example.com now matches the setup.");
    expect(fake.bots.map((bot) => bot.name).toSorted()).toEqual(["Builder", "Lead", "Reviewer"]);
    const created = saves(fake.calls).map((call) => call.args);
    expect(created.map(([id]) => id)).toEqual([null, null]);
    for (const bot of fake.bots) {
      expect(bot.job.length).toBeGreaterThan(100);
      // The global traits go into each bot's job, since Loop has no shared context.
      expect(bot.job).toContain("Owner");
      expect(bot).toMatchObject({ mcpServers: [], policy: "ask", routines: [] });
    }
  });

  it("an update keeps the bot's other fields", async () => {
    const live: Bot = {
      id: "b1",
      name: "Builder",
      job: "An old job.",
      projectId: "p1",
      threadId: "t1",
      createdAt: 1,
      updatedAt: 2,
      icon: { glyph: "hammer", color: "blue" },
      face: "moss",
      shape: "drop",
      model: "loop-model",
      mcpServers: ["github"],
      access: { github: "auto" },
      rules: [{ tool: "send_email", decision: "deny" }],
      folders: ["/work/repo"],
      policy: "auto",
      routines: [
        {
          id: "r1",
          prompt: "Check the build.",
          schedule: { every: "day" },
          enabled: true,
          nextRunAt: 5,
          lastRunAt: 4,
        },
      ],
      triggers: [
        {
          id: "g1",
          when: { kind: "thread-failed" },
          prompt: "Look.",
          enabled: true,
          gather: 5,
          lastFiredAt: 3,
          fired: 7,
        },
      ],
      canCreateBots: true,
      muted: true,
    };
    const fake = await startFakeLoop([structuredClone(live)]);
    const dir = starterSetup();

    const run = await cli(dir, [
      "sync",
      "--dir",
      ".",
      "--target",
      "loop",
      "--profile",
      signedIn(fake),
      "--yes",
    ]);

    expect(run.err).toBe("");
    expect(run.code).toBe(0);
    const [update] = saves(fake.calls).filter((call) => call.args[0] === "b1");
    expect(update?.args[1]).not.toHaveProperty("id");
    expect(update?.args[1]).not.toHaveProperty("projectId");
    // Routines and triggers go back as their input fields only.
    expect(update?.args[1]).toMatchObject({
      routines: [
        { id: "r1", prompt: "Check the build.", schedule: { every: "day" }, enabled: true },
      ],
      triggers: [
        { id: "g1", when: { kind: "thread-failed" }, prompt: "Look.", enabled: true, gather: 5 },
      ],
    });
    expect(update?.args[1]).not.toHaveProperty(["routines", 0, "nextRunAt"]);
    expect(update?.args[1]).not.toHaveProperty(["triggers", 0, "fired"]);
    const after = fake.bots.find((bot) => bot.id === "b1");
    const { job, updatedAt, ...rest } = after ?? live;
    const { job: oldJob, updatedAt: oldUpdatedAt, ...before } = live;
    expect(job).not.toBe(oldJob);
    expect(job).toContain("You're the Builder");
    expect(updatedAt).not.toBe(oldUpdatedAt);
    expect(rest).toEqual(before);
  });

  it("a second sync changes nothing", async () => {
    const fake = await startFakeLoop();
    const dir = starterSetup();
    const profile = signedIn(fake);
    expect(
      (await cli(dir, ["sync", "--dir", ".", "--target", "loop", "--profile", profile, "--yes"]))
        .code,
    ).toBe(0);
    expect(fake.bots).toHaveLength(3);
    fake.calls = [];

    const again = await cli(dir, [
      "sync",
      "--dir",
      ".",
      "--target",
      "loop",
      "--profile",
      profile,
      "--yes",
    ]);
    const plan = await cli(dir, ["plan", "--dir", ".", "--target", "loop", "--profile", profile]);

    expect(again.code).toBe(0);
    expect(plan.code).toBe(0);
    expect(saves(fake.calls)).toEqual([]);
    expect(plan.out).toContain("Up to date.");
    expect(fake.bots).toHaveLength(3);
  });

  it("notes every feature Loop can't hold", async () => {
    const fake = await startFakeLoop();
    const dir = starterSetup({
      "skills/review/SKILL.md": "---\nname: review\n---\n\nReview the work.\n",
    });
    const target = `${dir}/targets/loop/target.yaml`;
    writeFileSync(
      target,
      readFileSync(target, "utf8")
        .replace(/^id: loop$/m, "id: loop\nworkspace: team-a")
        .replace("[lead, builder, reviewer]", "[lead, { id: builder, runtime: laptop }, reviewer]"),
    );

    const run = await cli(dir, [
      "plan",
      "--dir",
      ".",
      "--target",
      "loop",
      "--profile",
      signedIn(fake),
    ]);

    expect(run.err).toBe("");
    expect(run.code).toBe(0);
    const notes = run.out.split("\n").filter((line) => line.trimStart().startsWith("· "));
    expect(notes).toEqual([
      "  · Loop has no skills: skill review isn't synced",
      "  · Loop has no squads: squad starter isn't synced",
      "  · Loop has no workflows: workflow request isn't synced",
      "  · Loop names models by its own ids: model claude-opus-5-5 isn't synced, and each bot keeps the model Loop gives it",
      "  · Loop has no descriptions: agent descriptions aren't synced",
      "  · Loop has no concurrency setting: concurrency for agents Builder and Reviewer isn't synced",
      "  · Loop has no runtimes: runtime laptop isn't used",
      "  · Loop has no workspaces: workspace team-a isn't used, and this target syncs into the signed-in account",
    ]);
  });

  it("notes the --workspace flag", async () => {
    const fake = await startFakeLoop();
    const dir = starterSetup();

    const run = await cli(dir, [
      "plan",
      "--dir",
      ".",
      "--target",
      "loop",
      "--profile",
      signedIn(fake),
      "--workspace",
      "other",
    ]);

    expect(run.code).toBe(0);
    expect(run.out).toContain("· Loop has no workspaces: workspace other isn't used");
  });

  it("tests reach no real Loop", async () => {
    for (const name of DATA_DIR_VARIABLES) {
      const value = process.env[name] ?? "";
      expect(value, name).not.toBe("");
      expect(relative(tmpdir(), value).startsWith(".."), `${name}=${value}`).toBe(false);
    }
    const dir = starterSetup();

    const run = await cli(dir, ["plan", "--dir", ".", "--target", "loop"], connector);

    expect(run.code).toBe(1);
    expect(run.err).toContain("Not signed in to n8n Loop in");
  });
});
