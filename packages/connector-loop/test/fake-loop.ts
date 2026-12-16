// A stand-in for n8n Loop's account server: `POST /api/call` for `listBots`, `saveBot` and
// `deleteBot`, on 127.0.0.1, with the bots in memory. A save replaces the bot the way Loop does.

import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

import { afterEach } from "vitest";

export type Bot = Record<string, unknown> & { id: string; name: string; job: string };

export interface Call {
  name: string;
  args: unknown[];
}

export interface FakeLoop {
  url: string;
  token: string;
  bots: Bot[];
  calls: Call[];
}

const TOKEN = "fake-token";
/** The oldest API version Loop serves. */
const MIN_API_VERSION = 2;
/** The fields a save keeps from the stored bot when the input leaves them out. */
const KEPT = ["icon", "face", "shape", "model"];

const running: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of running.splice(0)) await close();
});

type Row = Record<string, unknown>;
const isRow = (value: unknown): value is Row =>
  !!value && typeof value === "object" && !Array.isArray(value);
const rowsOf = (value: unknown): Row[] => (Array.isArray(value) ? value.filter(isRow) : []);

/** Stores `input` as bot `id`, keeping only what Loop keeps from `old`. */
const store = (id: string, input: Row, old: Bot | undefined): Bot => {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const job = typeof input.job === "string" ? input.job.trim() : "";
  if (!name || name.length > 60) throw new Error("name: must be 1 to 60 characters");
  if (job.length > 20_000) throw new Error("job: must be at most 20000 characters");
  if (!Array.isArray(input.mcpServers) || typeof input.policy !== "string") {
    throw new Error("mcpServers and policy are required");
  }
  if (!Array.isArray(input.routines)) throw new Error("routines is required");
  const now = Date.now();
  const bot: Bot = {
    ...input,
    id,
    name,
    job,
    projectId: `p-${id}`,
    threadId: `t-${id}`,
    createdAt: now,
    updatedAt: now,
  };
  if (old) {
    bot.projectId = old.projectId;
    bot.threadId = old.threadId;
    bot.createdAt = old.createdAt;
    for (const key of KEPT)
      if (input[key] === undefined && old[key] !== undefined) bot[key] = old[key];
  }
  const oldRoutines = rowsOf(old?.routines);
  bot.routines = rowsOf(input.routines).map((routine) => {
    const kept = oldRoutines.find(
      (candidate) => routine.id !== undefined && candidate.id === routine.id,
    );
    return kept
      ? { ...routine, nextRunAt: kept.nextRunAt, lastRunAt: kept.lastRunAt }
      : { ...routine, id: randomUUID(), nextRunAt: null, lastRunAt: null };
  });
  if (input.triggers !== undefined) {
    const oldTriggers = rowsOf(old?.triggers);
    bot.triggers = rowsOf(input.triggers).map((trigger) => {
      const kept = oldTriggers.find(
        (candidate) => trigger.id !== undefined && candidate.id === trigger.id,
      );
      return kept
        ? { ...trigger, lastFiredAt: kept.lastFiredAt, fired: kept.fired }
        : { ...trigger, id: randomUUID(), lastFiredAt: null, fired: 0 };
    });
  }
  return bot;
};

const answer = (fake: FakeLoop, name: string, args: unknown[]): unknown => {
  if (name === "listBots") return { bots: fake.bots };
  if (name === "saveBot") {
    const [id, input] = args;
    if (!isRow(input) || (id !== null && typeof id !== "string")) {
      throw new Error("saveBot: expected [id, input]");
    }
    if (id === null) {
      const bot = store(randomUUID(), input, undefined);
      fake.bots.push(bot);
      return bot;
    }
    const index = fake.bots.findIndex((bot) => bot.id === id);
    if (index < 0) throw new Error(`Unknown bot ${id}`);
    const bot = store(id, input, fake.bots[index]);
    fake.bots[index] = bot;
    return bot;
  }
  if (name === "deleteBot") {
    fake.bots = fake.bots.filter((bot) => bot.id !== args[0]);
    return null;
  }
  throw new Error(`Unknown call ${name}`);
};

/** Starts a fake Loop with `bots`. It stops after the test. */
export const startFakeLoop = async (bots: Bot[] = []): Promise<FakeLoop> => {
  const fake: FakeLoop = { url: "", token: TOKEN, bots, calls: [] };
  const server = createServer((req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    };
    if (req.method !== "POST" || req.url !== "/api/call") return send(404, { error: "Not found." });
    if (Number(req.headers["x-n8n-loop-api"]) < MIN_API_VERSION || !req.headers["x-n8n-loop-api"]) {
      return send(426, { error: "This version of n8n Loop is too old for the host." });
    }
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { error: "Signed out." });
    let text = "";
    req.on("data", (chunk: Buffer) => (text += chunk.toString("utf8")));
    req.on("end", () => {
      const body: unknown = JSON.parse(text);
      if (!isRow(body) || typeof body.name !== "string" || !Array.isArray(body.args)) {
        return send(400, { error: "Expected {name, args}." });
      }
      fake.calls.push({ name: body.name, args: body.args });
      try {
        send(200, { ok: true, value: answer(fake, body.name, body.args) ?? null });
      } catch (error) {
        send(200, { ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("the fake Loop has no port");
  fake.url = `http://127.0.0.1:${address.port}`;
  running.push(() => new Promise((resolve) => server.close(() => resolve())));
  return fake;
};
