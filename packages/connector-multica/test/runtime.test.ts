import { describe, expect, it } from "vitest";

import { baseFiles, fake, freshState, planWith, render, summaries, syncWith } from "./helpers.ts";
import type { Fake, FakeState, Files } from "./helpers.ts";

type Runtime = NonNullable<FakeState["runtimes"]>[number];

const CLAUDE: Runtime = {
  id: "rt-claude",
  name: "Claude (studio)",
  custom_name: "Studio",
  provider: "claude",
  status: "online",
};
const CODEX: Runtime = {
  id: "rt-codex",
  name: "Codex (studio)",
  provider: "codex",
  status: "online",
};
/** A second Codex runtime, on another machine. */
const LAPTOP: Runtime = { ...CODEX, id: "rt-codex-2", name: "Codex (laptop)" };
/** An offline runtime the workspace kept, under the name of the one that's online. */
const STALE: Runtime = { ...CODEX, id: "rt-codex-old", status: "offline" };
/** A runtime that takes no thinking level, as Multica's Cursor Agent does. */
const CURSOR: Runtime = {
  id: "rt-cursor",
  name: "Cursor (studio)",
  provider: "cursor",
  status: "online",
  thinking: false,
};

/** The base files, with the target's `agents` set to `agents`. */
const withAgents = (agents: string): Files => ({
  ...baseFiles(),
  "targets/t/target.yaml": (baseFiles()["targets/t/target.yaml"] ?? "").replace(
    "agents: [alpha, beta]",
    `agents: ${agents}`,
  ),
});

/** A workspace whose agents run on `CLAUDE`, with `others` beside it. */
const onClaude = (...others: Runtime[]): FakeState => {
  const state = freshState();
  state.runtimes = [CLAUDE, ...others];
  for (const agent of state.agents) agent.runtime_id = CLAUDE.id;
  return state;
};

/** The base files, with no thinking level in Alpha's model. */
const withoutThinking = (): Files => ({
  ...baseFiles(),
  "agents/alpha.yaml": (baseFiles()["agents/alpha.yaml"] ?? "").replace(
    "model: { id: test-model, thinking: high }",
    "model: { id: test-model }",
  ),
});

/** A target's agents with Alpha on Cursor, on `model`. */
const onCursor = (model: string): string =>
  `[{ id: alpha, runtime: cursor, model: ${model} }, beta]`;

const alphaOf = (multica: Fake) => multica.state().agents.find((agent) => agent.name === "Alpha");
/** Each `agent update` of Alpha, as the arguments after its id. */
const updatesOf = (multica: Fake): string[][] =>
  multica
    .calls()
    .filter(({ args }) => args.slice(0, 3).join(" ") === "agent update ag-alpha")
    .map(({ args }) => args.slice(3));
/** How many times the connector listed the runtimes. */
const listed = (multica: Fake): number =>
  multica.calls().filter(({ args }) => args.slice(0, 2).join(" ") === "runtime list").length;
const alphaLine = (lines: readonly string[]) => lines.find((line) => line.startsWith("~ Alpha"));
const manualOf = (lines: readonly string[]) => lines.filter((line) => line.startsWith("! Alpha"));

describe("a model with no thinking level", () => {
  it("sends none to an agent that has none", async () => {
    const multica = fake();
    const { changes, failed } = await syncWith(render(withoutThinking()), multica.env);
    expect(failed).toEqual([]);
    expect(alphaLine(summaries(changes))).toBe(
      "~ Alpha instructions (8 lines differ), description:  → Alpha does the work., model:  → test-model, max-concurrent-tasks: 1 → 2",
    );
    expect(updatesOf(multica).flat()).not.toContain("--thinking-level");
  });

  it("clears the one the agent has, then matches", async () => {
    const rendered = render(withoutThinking());
    const multica = fake();
    await syncWith(rendered, multica.env);
    multica.set((state) => {
      for (const agent of state.agents) agent.thinking_level = "high";
    });

    const { changes, failed } = await syncWith(rendered, multica.env);
    expect(failed).toEqual([]);
    // Beta's model has a thinking level, and it's the one Beta has: only Alpha's changes.
    expect(summaries(changes).filter((line) => line.startsWith("~"))).toEqual([
      "~ Alpha thinking-level: high → none",
    ]);
    expect(updatesOf(multica).at(-1)).toEqual(["--thinking-level", ""]);
    expect(alphaOf(multica)?.thinking_level).toBe("");
    expect((await planWith(rendered, multica.env)).changes.filter(({ note }) => !note)).toEqual([]);
  });
});

describe("a target's runtime for an agent", () => {
  it("moves the agent there, in one update with its model, then matches", async () => {
    const rendered = render(
      withAgents("[{ id: alpha, runtime: codex, model: { id: gpt } }, beta]"),
    );
    const multica = fake(onClaude(CODEX));
    const { changes, failed } = await syncWith(rendered, multica.env);
    expect(failed).toEqual([]);
    expect(alphaLine(summaries(changes))).toBe(
      "~ Alpha instructions (8 lines differ), runtime: Claude (studio) → Codex (studio), description:  → Alpha does the work., model:  → gpt, max-concurrent-tasks: 1 → 2",
    );
    expect(updatesOf(multica)).toEqual([
      [
        "--instructions",
        rendered.agents[0]?.instructions,
        "--runtime-id",
        "rt-codex",
        "--description",
        "Alpha does the work.",
        "--model",
        "gpt",
        "--max-concurrent-tasks",
        "2",
      ],
    ]);
    expect(multica.state().agents.map((agent) => agent.runtime_id)).toEqual([
      "rt-codex",
      "rt-claude",
    ]);
    expect((await planWith(rendered, multica.env)).changes.filter(({ note }) => !note)).toEqual([]);
  });

  it("clears the thinking level on the way to a runtime that takes none", async () => {
    const multica = fake(onClaude(CURSOR));
    await syncWith(render(), multica.env);
    expect(alphaOf(multica)).toMatchObject({ model: "test-model", thinking_level: "high" });

    // With a thinking level, Multica refuses the whole update, so the agent stays as it was.
    const refused = await syncWith(
      render(withAgents(onCursor("{ id: composer, thinking: high }"))),
      multica.env,
    );
    expect(refused.failed.map(({ message }) => message)).toEqual([
      'multica agent update ag-alpha: runtime "cursor" does not support a per-agent reasoning effort',
    ]);
    expect(alphaOf(multica)).toMatchObject({ runtime_id: "rt-claude", model: "test-model" });

    const { changes, failed } = await syncWith(
      render(withAgents(onCursor("{ id: composer }"))),
      multica.env,
    );
    expect(failed).toEqual([]);
    expect(alphaLine(summaries(changes))).toBe(
      "~ Alpha runtime: Claude (studio) → Cursor (studio), model: test-model → composer, thinking-level: high → none",
    );
    expect(alphaOf(multica)).toMatchObject({
      runtime_id: "rt-cursor",
      model: "composer",
      thinking_level: "",
    });
  });

  // One case per sync, so each stays well inside the test timeout on a loaded runner.
  it.each([
    ["provider", "claude"],
    ["name", "Claude (studio)"],
    ["given name", "Studio"],
    ["id", "rt-claude"],
  ])("leaves the agent on a runtime that matches by %s: %s", async (_, runtime) => {
    const multica = fake(onClaude(CODEX));
    const { changes } = await syncWith(
      render(withAgents(`[{ id: alpha, runtime: ${runtime} }, beta]`)),
      multica.env,
    );
    expect(manualOf(summaries(changes))).toEqual([]);
    expect(alphaLine(summaries(changes))).not.toContain("runtime:");
    expect(updatesOf(multica).flat()).not.toContain("--runtime-id");
  });

  it.each(["online", "offline"])(
    "leaves the agent on its own runtime, %s, when another one matches too",
    async (status) => {
      const own: Runtime = { ...LAPTOP, status };
      const state = onClaude(own, CODEX);
      for (const agent of state.agents) agent.runtime_id = own.id;
      const multica = fake(state);
      const { changes } = await syncWith(
        render(withAgents("[{ id: alpha, runtime: codex }, beta]")),
        multica.env,
      );
      expect(manualOf(summaries(changes))).toEqual([]);
      expect(updatesOf(multica).flat()).not.toContain("--runtime-id");
    },
  );

  it("picks the one runtime that's online when several match", async () => {
    const multica = fake(onClaude(STALE, CODEX));
    const { failed } = await syncWith(
      render(withAgents("[{ id: alpha, runtime: Codex (studio), model: { id: gpt } }, beta]")),
      multica.env,
    );
    expect(failed).toEqual([]);
    expect(alphaOf(multica)?.runtime_id).toBe("rt-codex");
  });

  it("picks the only runtime that matches, even when it's offline", async () => {
    const multica = fake(onClaude(STALE));
    const { failed } = await syncWith(
      render(withAgents("[{ id: alpha, runtime: codex, model: { id: gpt } }, beta]")),
      multica.env,
    );
    expect(failed).toEqual([]);
    expect(alphaOf(multica)?.runtime_id).toBe("rt-codex-old");
  });

  it("prints ! when no runtime matches or several do, and holds the agent's model and thinking level back", async () => {
    const rendered = render(
      withAgents("[{ id: alpha, runtime: codex, model: { id: gpt, thinking: high } }, beta]"),
    );
    const none = fake(onClaude());
    const first = await syncWith(rendered, none.env);
    expect(manualOf(summaries(first.changes))).toEqual([
      "! Alpha: runtime codex: no runtime has this id, name or provider; `multica runtime list` shows them",
    ]);
    expect(alphaLine(summaries(first.changes))).toBe(
      "~ Alpha instructions (8 lines differ), description:  → Alpha does the work., max-concurrent-tasks: 1 → 2",
    );
    expect(alphaOf(none)).toMatchObject({
      runtime_id: "rt-claude",
      model: "",
      thinking_level: "",
    });

    // The line names the runtimes still in the running: the offline one is out.
    const { changes } = await planWith(rendered, fake(onClaude(STALE, CODEX, LAPTOP)).env);
    expect(manualOf(summaries(changes))).toEqual([
      "! Alpha: runtime codex matches Codex (studio) and Codex (laptop): write one's name, or its id from `multica runtime list`",
    ]);
  });

  it("lists the runtimes only when the target names one", async () => {
    const without = fake(onClaude(CODEX));
    const plain = await planWith(render(), without.env);
    expect(listed(without)).toBe(0);
    expect(plain.live.runtimes).toEqual([]);

    const named = fake(onClaude(CODEX));
    await planWith(render(withAgents("[{ id: alpha, runtime: claude }, beta]")), named.env);
    expect(listed(named)).toBe(1);
  });
});
