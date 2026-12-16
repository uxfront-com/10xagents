import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { dataDirOf, readSession } from "../src/session.ts";
import type { Bot } from "./fake-loop.ts";
import { startFakeLoop } from "./fake-loop.ts";
import { cli, signedIn, starterSetup, tempDir, writeFiles } from "./helpers.ts";

const bot = (id: string, name: string, job = "A job."): Bot => ({
  id,
  name,
  job,
  mcpServers: [],
  policy: "ask",
  routines: [],
});

const plan = (dir: string, profile: string) =>
  cli(dir, ["plan", "--dir", ".", "--target", "loop", "--profile", profile]);

describe("finding the session", () => {
  const home = "/home/sam";

  it("takes --profile, then LOOP_DATA_DIR, then the app's folder for the platform", () => {
    const env = {
      LOOP_DATA_DIR: "/data/loop",
      APPDATA: "C:\\Users\\sam\\AppData\\Roaming",
      XDG_DATA_HOME: "/xdg",
    };
    expect(dataDirOf("/given", { env, home, platform: "linux" })).toBe("/given");
    expect(dataDirOf(undefined, { env, home, platform: "linux" })).toBe("/data/loop");
    expect(dataDirOf(undefined, { env: { XDG_DATA_HOME: "/xdg" }, home, platform: "linux" })).toBe(
      "/xdg/n8n-loop",
    );
    expect(dataDirOf(undefined, { env: {}, home, platform: "linux" })).toBe(
      "/home/sam/.local/share/n8n-loop",
    );
    expect(dataDirOf(undefined, { env: {}, home, platform: "win32" })).toBe(
      join(home, "AppData", "Roaming", "n8n Loop"),
    );
    expect(dataDirOf(undefined, { env: {}, home, platform: "darwin" })).toBe(
      "/home/sam/Library/Application Support/n8n Loop",
    );
  });

  it("finds the app's older folder on macOS when only it exists", () => {
    const dir = tempDir();
    mkdirSync(join(dir, "Library", "Application Support", "Rokura"), { recursive: true });
    expect(dataDirOf(undefined, { env: {}, home: dir, platform: "darwin" })).toBe(
      join(dir, "Library", "Application Support", "Rokura"),
    );
  });

  it("reads the app's plain session once it has synced, else loop login's", () => {
    const cliSession = { serverUrl: "http://127.0.0.1:1", token: "c", email: "c@example.com" };
    const dir = writeFiles(tempDir(), {
      "account-session.json": JSON.stringify({
        plain: { serverUrl: "http://127.0.0.1:2", token: "a", synced: false },
      }),
      "cli-session.json": JSON.stringify(cliSession),
    });
    expect(readSession(dir)).toEqual({ dataDir: dir, ...cliSession });
    writeFileSync(
      join(dir, "account-session.json"),
      JSON.stringify({ plain: { serverUrl: "http://127.0.0.1:2", token: "a", synced: true } }),
    );
    expect(readSession(dir)).toEqual({ dataDir: dir, serverUrl: "http://127.0.0.1:2", token: "a" });
  });

  it("says to run loop login when there's no usable session", () => {
    const empty = tempDir();
    expect(() => readSession(empty)).toThrow(
      `Not signed in to n8n Loop in ${empty}: run loop login`,
    );
    const noToken = writeFiles(tempDir(), {
      "cli-session.json": JSON.stringify({ serverUrl: "http://127.0.0.1:9" }),
    });
    expect(() => readSession(noToken)).toThrow("Not signed in");
    const broken = writeFiles(tempDir(), { "cli-session.json": "{" });
    expect(() => readSession(broken)).toThrow("Not signed in");
  });
});

describe("talking to Loop", () => {
  it("names the server's host when the session has no email", async () => {
    const fake = await startFakeLoop();
    const profile = writeFiles(tempDir(), {
      "cli-session.json": JSON.stringify({ serverUrl: fake.url, token: fake.token }),
    });
    const dir = starterSetup();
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
    expect(run.code).toBe(0);
    expect(run.out).toContain(`Applied; ${new URL(fake.url).host} now matches the setup.`);
  });

  it("calls a server whose URL ends in a slash", async () => {
    const fake = await startFakeLoop();
    const run = await plan(starterSetup(), signedIn({ ...fake, url: `${fake.url}/` }));
    expect(run.code).toBe(0);
    expect(fake.calls.map((call) => call.name)).toEqual(["listBots"]);
  });

  it("says to sign in again when Loop refuses the token", async () => {
    const fake = await startFakeLoop();
    const profile = signedIn({ ...fake, token: "expired" });
    const run = await plan(starterSetup(), profile);
    expect(run.code).toBe(1);
    expect(run.err).toContain(`the session in ${profile} is no longer signed in: run loop login`);
  });

  it("says to update the connector when Loop refuses its API version", async () => {
    const fake = await startFakeLoop();
    const original = globalThis.fetch;
    // A Loop that has moved on to a newer API answers 426 to version 2.
    globalThis.fetch = (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("x-n8n-loop-api", "1");
      return original(input, { ...init, headers });
    };
    try {
      const run = await plan(starterSetup(), signedIn(fake));
      expect(run.code).toBe(1);
      expect(run.err).toContain(
        "Loop no longer serves API version 2: update @10xagents/connector-loop",
      );
    } finally {
      globalThis.fetch = original;
    }
  });

  it("says when the server can't be reached", async () => {
    const fake = await startFakeLoop();
    const profile = signedIn({ ...fake, url: "http://127.0.0.1:1" });
    const run = await plan(starterSetup(), profile);
    expect(run.code).toBe(1);
    expect(run.err).toContain("n8n Loop listBots: can't reach the account server");
  });

  it("asks a person to act on two bots with one name, and leaves bots the target doesn't name", async () => {
    const fake = await startFakeLoop([
      bot("1", "Lead"),
      bot("2", " Lead "),
      bot("3", "Someone else"),
    ]);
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
    expect(run.out).toContain(
      "! Lead: 2 bots have this name in Loop; rename or delete all but one",
    );
    expect(run.code).toBe(1);
    expect(fake.calls.filter((call) => call.name === "deleteBot")).toEqual([]);
    expect(fake.bots.find((found) => found.id === "3")?.job).toBe("A job.");
  });

  it("reports a bot Loop refuses and still makes the others", async () => {
    const fake = await startFakeLoop([
      { id: "gone", name: "Builder", job: "Old.", mcpServers: [], policy: "ask", routines: [] },
    ]);
    const dir = starterSetup();
    const profile = signedIn(fake);
    // The bot disappears between the plan and the save.
    const original = globalThis.fetch;
    let listed = false;
    globalThis.fetch = async (input, init) => {
      const response = await original(input, init);
      if (!listed) {
        listed = true;
        fake.bots = [];
      }
      return response;
    };
    try {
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
      expect(run.code).toBe(1);
      expect(run.err + run.out).toContain("n8n Loop refused saveBot: Unknown bot gone");
      expect(fake.bots.map((found) => found.name).toSorted()).toEqual(["Lead", "Reviewer"]);
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("validate", () => {
  it("reports a name or prompt Loop would refuse", async () => {
    const long = "x".repeat(61);
    const dir = starterSetup();
    const lead = join(dir, "agents", "lead.yaml");
    writeFileSync(
      lead,
      readFileSync(lead, "utf8")
        .replace(/^name: Lead$/m, `name: ${long}`)
        .replace(/^ {2}role: \|-$/m, `  role: |-\n    ${"y".repeat(20_001)}`),
    );
    const run = await cli(dir, ["validate", "--dir", ".", "--target", "loop"]);
    const planned = await plan(dir, signedIn(await startFakeLoop()));
    expect(run.code).toBe(0);
    expect(planned.code).toBe(1);
    expect(planned.err).toContain(`agents.lead.name: is 61 characters, over Loop's 60`);
    expect(planned.err).toMatch(
      /agents\.lead: renders a prompt of \d+ characters, over Loop's 20000/,
    );
  });

  it("reports two agents with one name, before anything reaches Loop", async () => {
    const fake = await startFakeLoop();
    const dir = starterSetup();
    const reviewer = join(dir, "agents", "reviewer.yaml");
    writeFileSync(
      reviewer,
      readFileSync(reviewer, "utf8").replace(/^name: .*$/m, "name: ' Builder '"),
    );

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

    expect(run.code).toBe(1);
    expect(run.err).toContain(
      "agents.reviewer.name: is also agents.builder's name, and Loop matches bots by name: give each agent its own",
    );
    expect(fake.calls).toEqual([]);
    expect(fake.bots).toEqual([]);
  });
});
