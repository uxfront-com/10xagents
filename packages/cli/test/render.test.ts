import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { buildFiles, stableJson } from "../src/build.ts";
import { baseSetup, FIXTURES, promptOf, renderOk, run, writeSetup } from "./helpers.ts";
import type { Files } from "./helpers.ts";

const target = (lines: string[]): Files => ({
  "targets/t/target.yaml": [
    "id: t",
    "connector: fake",
    "workflows: [flow]",
    "agents: [alpha, beta]",
    "vars: { owner: Sam }",
    ...lines,
    "",
  ].join("\n"),
});

const globals: Files = {
  "traits/global/02-second.md": "Shared two.\n",
  "traits/global/01-first.md": "Shared one, for {{vars.owner}}.\n",
  "targets/t/traits/global/00-own.md": "Own zero.\n",
  "targets/t/traits/global/03-own.md": "Own three.\n",
};

const ALPHA = baseSetup()["agents/alpha.yaml"] ?? "";
const BETA = baseSetup()["agents/beta.yaml"] ?? "";

/** A template that titles the prompt with `title`. */
const titled = (title: string) =>
  `---\nslots:\n  role: { required: true }\n  handback: {}\n---\n${title}\n\n{{slot:role}}\n\n{{slot:handback}}\n`;

/** The squad instructions a setup renders. */
const squadOf = (files: Files) => renderOk({ ...baseSetup(), ...files }).squad?.instructions;

/** The instructions of the first squad a target with `squads:` and `line` renders. */
const firstSquadOf = (line: string, files: Files) =>
  renderOk({ ...baseSetup(), ...target(["squads:", line]), ...files }).squads[0]?.instructions;

describe("render", () => {
  it("leaves out an empty optional slot, heading included", () => {
    const prompt = promptOf(renderOk(baseSetup()), "alpha");
    expect(prompt).toBe(
      "# Alpha\n\n## Role\n\nYou're the Alpha.\n\n## What you hand back\n\nThe result.",
    );
    expect(prompt).not.toContain("## How you work");
  });

  it("orders globals by file name, the setup's before the target's own", () => {
    const rendered = renderOk({ ...baseSetup(), ...globals }, { sharedContext: true });
    expect(rendered.sharedContext).toBe(
      "Shared one, for Sam.\n\nShared two.\n\nOwn zero.\n\nOwn three.",
    );
  });

  it("appends globals at the end without {{global}} and without a shared context", () => {
    const rendered = renderOk({
      ...baseSetup(),
      ...globals,
      "templates/default.md":
        "---\nslots:\n  role: { heading: Role, required: true }\n  handback: {}\n---\n# {{agent.name}}\n\n{{slot:role}}\n\n{{slot:handback}}\n",
    });
    expect(promptOf(rendered, "alpha")).toBe(
      "# Alpha\n\n## Role\n\nYou're the Alpha.\n\nThe result.\n\nShared one, for Sam.\n\nShared two.\n\nOwn zero.\n\nOwn three.",
    );
    expect(rendered.sharedContext).toBe("");
  });

  it("renders globals at {{global}} without a shared context, and nothing there with one", () => {
    const files = { ...baseSetup(), ...globals };
    const inline = promptOf(renderOk(files), "alpha");
    expect(inline).toBe(
      "# Alpha\n\n## Role\n\nYou're the Alpha.\n\n## What you hand back\n\nThe result.\n\nShared one, for Sam.\n\nShared two.\n\nOwn zero.\n\nOwn three.",
    );
    const shared = renderOk(files, { sharedContext: true });
    expect(promptOf(shared, "alpha")).toBe(
      "# Alpha\n\n## Role\n\nYou're the Alpha.\n\n## What you hand back\n\nThe result.",
    );
  });

  it("uses the built-in default with no template set", () => {
    const rendered = renderOk(baseSetup());
    expect(rendered.agents.map((agent) => agent.template)).toEqual(["default", "default"]);
    expect(promptOf(rendered, "alpha")).toMatch(/^# Alpha\n\n## Role\n\n/);
  });

  it("lets a setup's templates/default.md replace the built-in default", () => {
    const rendered = renderOk({
      ...baseSetup(),
      "templates/default.md":
        "---\nslots:\n  role: { heading: Who, required: true }\n  handback: { heading: Output }\n---\n{{agent.name}} prompt\n\n{{slot:role}}\n\n{{slot:handback}}\n",
    });
    expect(promptOf(rendered, "alpha")).toBe(
      "Alpha prompt\n\n## Who\n\nYou're the Alpha.\n\n## Output\n\nThe result.",
    );
  });

  it("resolves templates in order: the agent's, the target's, the setup's default, the built-in", () => {
    const files: Files = {
      ...baseSetup(),
      "agents/alpha.yaml": ALPHA.replace("concurrency: 1", "concurrency: 1\ntemplate: short"),
      "templates/short.md": titled("Setup short"),
      "targets/t/templates/short.md": titled("Target short"),
      "templates/wide.md": titled("Wide"),
      ...target(["template: wide"]),
    };
    const rendered = renderOk(files);
    expect(promptOf(rendered, "alpha").split("\n")[0]).toBe("Target short");
    expect(promptOf(rendered, "beta").split("\n")[0]).toBe("Wide");
  });

  it("looks traits up in the target's folder first", () => {
    const rendered = renderOk({
      ...baseSetup(),
      "agents/alpha.yaml": ALPHA.replace("slots:", "slots:\n  boundaries: [{ trait: care }]"),
      "traits/care.md": "---\nsection: boundaries\n---\nShared care.\n",
      "targets/t/traits/care.md": "---\nsection: boundaries\n---\nTarget care.\n",
    });
    expect(promptOf(rendered, "alpha")).toContain("## Boundaries\n\nTarget care.");
  });

  it("fills a slot with the agent's fragments in order, with params", () => {
    const rendered = renderOk({
      ...baseSetup(),
      "agents/alpha.yaml": [
        "id: alpha",
        "name: Alpha",
        "description: d",
        "model: { id: m, thinking: low }",
        "concurrency: 1",
        "slots:",
        "  role: R.",
        "  how-you-work:",
        "    - |",
        "      Own text.",
        "    - { trait: second }",
        "    - { trait: first, params: { tone: dry, count: 2, loud: false } }",
        "  handback: H.",
        "",
      ].join("\n"),
      "traits/first.md":
        "---\nsection: how-you-work\nparams:\n  tone: string\n  count: number\n  loud: boolean\n  extra: { type: string, default: none }\n---\nTone {{params.tone}}, {{params.count}}, {{params.loud}}, {{params.extra}}.\n",
      "traits/second.md": "---\nsection: how-you-work\n---\n\n\nSecond.\n\n\n",
    });
    expect(promptOf(rendered, "alpha")).toContain(
      "## How you work\n\nOwn text.\n\nSecond.\n\nTone dry, 2, false, none.\n\n## What",
    );
  });

  it("adds a target's traits to that agent only, after its own", () => {
    const rendered = renderOk({
      ...baseSetup(),
      "agents/beta.yaml": BETA.replace(
        "  role: You're the Beta.",
        "  role: [You're the Beta., { trait: first }]",
      ),
      "traits/first.md": "---\nsection: role\n---\nFirst.\n",
      "traits/tone.md":
        "---\nsection: role\nparams: { greeting: { type: string, default: Hi } }\n---\n{{params.greeting}} there.\n",
      "targets/t/target.yaml": [
        "id: t",
        "connector: fake",
        "workflows: [flow]",
        "agents: [alpha, { id: beta, traits: [tone] }]",
        "squad: { name: S, leader: beta }",
        "",
      ].join("\n"),
    });
    expect(promptOf(rendered, "beta")).toContain("You're the Beta.\n\nFirst.\n\nHi there.");
    expect(promptOf(rendered, "alpha")).not.toContain("Hi there.");
    expect(rendered.squad?.leader).toBe("beta");
  });

  it("gives a target's trait its params and the target's override of it", () => {
    const rendered = renderOk({
      ...baseSetup(),
      "traits/tone.md":
        "---\nsection: role\nparams: { greeting: string }\n---\n{{params.greeting}}.\n",
      "targets/t/more.md": "More.\n",
      "targets/t/target.yaml": [
        "id: t",
        "connector: fake",
        "workflows: [flow]",
        "agents:",
        "  - alpha",
        "  - { id: beta, traits: [{ trait: tone, params: { greeting: Hello } }] }",
        "overrides:",
        "  traits.tone: { append: more.md }",
        "",
      ].join("\n"),
    });
    expect(promptOf(rendered, "beta")).toContain("You're the Beta.\n\nHello.\n\nMore.");
  });

  it("gives an agent a target's model, in its rendered agent and its texts", () => {
    const rendered = renderOk({
      ...baseSetup(),
      "agents/beta.yaml": BETA.replace(
        "  handback: The result.",
        "  handback: On {{agent.model.id}} at {{agent.model.thinking}}.",
      ),
      "targets/t/target.yaml": [
        "id: t",
        "connector: fake",
        "workflows: [flow]",
        "agents: [alpha, { id: beta, model: { id: m2, thinking: high } }]",
        "",
      ].join("\n"),
    });
    const agentOf = (id: string) => rendered.agents.find((agent) => agent.id === id);
    expect(agentOf("beta")?.model).toEqual({ id: "m2", thinking: "high" });
    expect(agentOf("alpha")?.model).toEqual({ id: "test-model", thinking: "low" });
    expect(promptOf(rendered, "beta")).toContain("On m2 at high.");
    expect(buildFiles(rendered).get("agents/beta.md")).toContain(
      "model:\n  id: m2\n  thinking: high\n",
    );
  });

  it("leaves a thinking level the model doesn't give out of the agent and its file", () => {
    const files = {
      ...baseSetup(),
      "agents/beta.yaml": BETA.replace(
        "model: { id: test-model, thinking: low }",
        "model: { id: m }",
      ),
    };
    const rendered = renderOk(files);
    expect(rendered.agents.find((agent) => agent.id === "beta")?.model).toEqual({ id: "m" });
    expect(buildFiles(rendered).get("agents/beta.md")).toContain("model:\n  id: m\nname: Beta\n");
    expect(
      run(
        writeSetup({
          ...files,
          "agents/beta.yaml": (files["agents/beta.yaml"] ?? "").replace(
            "  handback: The result.",
            "  handback: At {{agent.model.thinking}}.",
          ),
        }),
      ).errors,
    ).toEqual([
      "agents/beta.yaml: slots.handback: {{agent.model.thinking}} is not a text field of the agent",
    ]);
  });

  it("gives an agent a target's runtime, in its rendered agent, its texts and its file", () => {
    const rendered = renderOk({
      ...baseSetup(),
      "agents/beta.yaml": BETA.replace(
        "  handback: The result.",
        "  handback: On {{agent.runtime}} with {{agent.model.id}}.",
      ),
      "targets/t/target.yaml": [
        "id: t",
        "connector: fake",
        "workflows: [flow]",
        "agents: [alpha, { id: beta, runtime: codex, model: { id: m2 } }]",
        "",
      ].join("\n"),
    });
    const agentOf = (id: string) => rendered.agents.find((agent) => agent.id === id);
    expect(agentOf("beta")).toMatchObject({ runtime: "codex", model: { id: "m2" } });
    expect(agentOf("beta")?.model).not.toHaveProperty("thinking");
    expect(agentOf("alpha")).not.toHaveProperty("runtime");
    expect(promptOf(rendered, "beta")).toContain("On codex with m2.");
    expect(buildFiles(rendered).get("agents/beta.md")).toContain("name: Beta\nruntime: codex\n");
    expect(buildFiles(rendered).get("agents/alpha.md")).not.toContain("runtime:");
  });

  it("applies a target entry's traits and model together", () => {
    const rendered = renderOk({
      ...baseSetup(),
      "traits/tone.md": "---\nsection: role\n---\nCalm.\n",
      "targets/t/target.yaml": [
        "id: t",
        "connector: fake",
        "workflows: [flow]",
        "agents: [alpha, { id: beta, traits: [tone], model: { id: m2, thinking: high } }]",
        "",
      ].join("\n"),
    });
    expect(promptOf(rendered, "beta")).toContain("You're the Beta.\n\nCalm.");
    expect(rendered.agents.find((agent) => agent.id === "beta")?.model).toEqual({
      id: "m2",
      thinking: "high",
    });
  });

  it("ends without a trailing newline, whatever the sources end with", () => {
    const rendered = renderOk(
      {
        ...baseSetup(),
        "agents/alpha.yaml": ALPHA.replace(
          "  handback: The result.",
          "  handback: |+\n    The result.\n\n\n",
        ),
        "traits/global/01-a.md": "Global.\n\n\n",
        "workflows/flow/steps/todo.md": "Start.\r\n\r\n",
        "squad.md": "Squad.\n\n",
      },
      { sharedContext: true },
    );
    const texts = [
      ...rendered.agents.map((agent) => agent.instructions),
      rendered.sharedContext,
      rendered.squad?.instructions ?? "",
      ...rendered.workflows.flatMap((workflow) =>
        workflow.columns.map((column) => column.instructions ?? "x"),
      ),
    ];
    for (const text of texts) expect(text).not.toMatch(/\s$/);
    expect(promptOf(rendered, "alpha").endsWith("The result.")).toBe(true);
    for (const [path, content] of buildFiles(rendered)) {
      if (path.endsWith(".md")) expect(content).not.toMatch(/\n$/);
    }
  });

  it("puts squad.role and the leader in the rendered squad", () => {
    const rendered = renderOk({
      ...baseSetup(),
      "squad.md": "Work together, {{vars.owner}}.\n",
      ...target(["squad: { name: Crew, leader: beta }"]),
    });
    expect(rendered.squad).toEqual({
      name: "Crew",
      leader: "beta",
      instructions: "Work together, Sam.",
      members: { alpha: "member", beta: "Reviews the work." },
    });
    expect(buildFiles(rendered).get("squad.md")).toBe(
      "---\nleader: beta\nmembers:\n  alpha: member\n  beta: Reviews the work.\nname: Crew\n---\n\nWork together, Sam.",
    );
  });

  it("takes squad instructions from the target's file, then its squad.md, then the setup's", () => {
    const leader = target(["squad: { name: S, leader: alpha }"]);
    expect(squadOf({ ...leader })).toBe("");
    expect(squadOf({ ...leader, "squad.md": "Setup." })).toBe("Setup.");
    expect(squadOf({ ...leader, "squad.md": "Setup.", "targets/t/squad.md": "Target." })).toBe(
      "Target.",
    );
    expect(
      squadOf({
        ...target(["squad: { name: S, leader: alpha, instructions: crew.md }"]),
        "targets/t/squad.md": "Target.",
        "targets/t/crew.md": "Crew file.",
      }),
    ).toBe("Crew file.");
  });

  it("lists the single squad key's squad in squads too, with the id squad", () => {
    const rendered = renderOk({
      ...baseSetup(),
      "squad.md": "Work together.\n",
      ...target(["squad: { name: Crew, leader: beta }"]),
    });
    expect(rendered.squads).toEqual([{ id: "squad", ...rendered.squad }]);
  });

  it("renders each of squads with only its members, their roles here, and its own file", () => {
    const rendered = renderOk({
      ...baseSetup(),
      "agents/gamma.yaml": ALPHA.replace(/alpha/g, "gamma").replace(/Alpha/g, "Gamma"),
      "squad.md": "Not for squads.\n",
      "squads/product.md": "Ship it, {{vars.owner}}.\n",
      "squads/ops.md": "Setup ops.\n",
      "targets/t/squads/ops.md": "Target ops.\n",
      "targets/t/target.yaml": [
        "id: t",
        "connector: fake",
        "workflows: [flow]",
        "agents: [alpha, beta, gamma]",
        "vars: { owner: Sam }",
        "squads:",
        "  product: { name: Product, leader: alpha, members: [beta] }",
        "  ops: { name: Ops, leader: beta, members: [alpha, { id: beta, role: On call }] }",
        "",
      ].join("\n"),
    });
    expect(rendered.squad).toBeUndefined();
    expect(rendered.squads).toEqual([
      {
        id: "product",
        name: "Product",
        leader: "alpha",
        instructions: "Ship it, Sam.",
        members: { alpha: "member", beta: "Reviews the work." },
      },
      {
        id: "ops",
        name: "Ops",
        leader: "beta",
        instructions: "Target ops.",
        members: { beta: "On call", alpha: "member" },
      },
    ]);
    const files = buildFiles(rendered);
    expect([...files.keys()].filter((path) => path.includes("squad"))).toEqual([
      "squads/product.md",
      "squads/ops.md",
    ]);
    expect(files.get("squads/ops.md")).toBe(
      "---\nleader: beta\nmembers:\n  alpha: member\n  beta: On call\nname: Ops\n---\n\nTarget ops.",
    );
  });

  it("takes a squad's instructions from its file, then the target's squads/, then the setup's", () => {
    const one = "  one: { name: One, leader: alpha }";
    expect(firstSquadOf(one, { "squad.md": "Single." })).toBe("");
    expect(firstSquadOf(one, { "squads/one.md": "Setup." })).toBe("Setup.");
    expect(
      firstSquadOf(one, { "squads/one.md": "Setup.", "targets/t/squads/one.md": "Target." }),
    ).toBe("Target.");
    expect(
      firstSquadOf("  one: { name: One, leader: alpha, instructions: crew.md }", {
        "targets/t/squads/one.md": "Target.",
        "targets/t/crew.md": "Crew file.",
      }),
    ).toBe("Crew file.");
  });

  it("changes only the global trait a replace override names", () => {
    const files = { ...baseSetup(), ...globals };
    const before = renderOk(files, { sharedContext: true }).sharedContext;
    const after = renderOk(
      {
        ...files,
        ...target(["overrides:", "  traits.global.02-second: { replace: two.md }"]),
        "targets/t/two.md": "Replaced two, for {{vars.owner}}.\n",
      },
      { sharedContext: true },
    ).sharedContext;
    expect(before.split("\n\n")).toEqual([
      "Shared one, for Sam.",
      "Shared two.",
      "Own zero.",
      "Own three.",
    ]);
    expect(after.split("\n\n")).toEqual([
      "Shared one, for Sam.",
      "Replaced two, for Sam.",
      "Own zero.",
      "Own three.",
    ]);
  });

  it("appends to a step and to an opt-in trait with one blank line, and replaces a step", () => {
    const rendered = renderOk({
      ...baseSetup(),
      "agents/alpha.yaml": ALPHA.replace("slots:", "slots:\n  boundaries: [{ trait: care }]"),
      "traits/care.md": "---\nsection: boundaries\n---\nCare.\n",
      ...target([
        "overrides:",
        "  workflows.flow.steps.todo: { append: more.md }",
        "  workflows.flow.steps.review: { replace: more.md }",
        "  workflows.flow.steps.blocked: { replace: more.md }",
        "  traits.care: { append: more.md }",
      ]),
      "targets/t/more.md": "\nMore for {{vars.owner}}.\n\n",
    });
    const columns = rendered.workflows[0]?.columns ?? [];
    expect(columns.map((column) => column.instructions)).toEqual([
      "Start the work.\n\nMore for Sam.",
      "More for Sam.",
      "More for Sam.",
      undefined,
    ]);
    expect(promptOf(rendered, "alpha")).toContain("## Boundaries\n\nCare.\n\nMore for Sam.");
  });

  it("renders workflow references with the connector's column names", () => {
    const rendered = renderOk(
      {
        ...baseSetup(),
        "workflows/flow/steps/todo.md":
          "Go to {{workflows.flow.columns.review}} from {{workflows.flow.entry}}.\n",
      },
      {
        columnNames: (workflows) =>
          Object.fromEntries(
            workflows.map((workflow) => [
              workflow.id,
              Object.fromEntries(
                workflow.columns.map((column) => [column.key, `Flow ${column.name ?? column.key}`]),
              ),
            ]),
          ),
      },
    );
    const todo = rendered.workflows[0]?.columns[0];
    expect(todo?.instructions).toBe("Go to Flow Review from Flow To do.");
    expect(todo?.name).toBe("Flow To do");
  });

  it("names a column by its key when it has no name", () => {
    const rendered = renderOk({
      ...baseSetup(),
      "workflows/flow/steps/todo.md": "{{workflows.flow.columns.todo}}\n",
      "workflows/flow/workflow.yaml": baseSetup()["workflows/flow/workflow.yaml"]!.replace(
        "key: todo, name: To do,",
        "key: todo,",
      ),
    });
    expect(rendered.workflows[0]?.columns[0]?.instructions).toBe("todo");
  });

  it("sets the workspace to the target's id unless target.yaml names one", () => {
    expect(renderOk(baseSetup()).target.workspace).toBe("t");
    expect(renderOk({ ...baseSetup(), ...target(["workspace: acme"]) }).target.workspace).toBe(
      "acme",
    );
  });

  it("leaves a template's indentation, and keeps a code block whole", () => {
    const rendered = renderOk({
      ...baseSetup(),
      "agents/alpha.yaml": ALPHA.replace(
        "  role: You're the Alpha.",
        "  role: |\n    Run:\n\n    ```bash\n    a\n\n    b\n    ```",
      ),
    });
    expect(promptOf(rendered, "alpha")).toContain(
      "## Role\n\nRun:\n\n```bash\na\n\nb\n```\n\n## What",
    );
  });
});

describe("build files", () => {
  it("writes the same bytes for the same setup", () => {
    const dir = join(FIXTURES, "ok");
    const first = run(dir, "ok", { sharedContext: true });
    const second = run(dir, "ok", { sharedContext: true });
    expect(first.errors).toEqual([]);
    expect(first.rendered).toBeDefined();
    expect(second.rendered).toBeDefined();
    if (!first.rendered || !second.rendered) return;
    expect([...buildFiles(first.rendered)]).toEqual([...buildFiles(second.rendered)]);
    expect([...buildFiles(first.rendered).keys()].toSorted()).toEqual([
      "agents/builder.md",
      "agents/lead.md",
      "agents/planner.md",
      "shared-context.md",
      "squad.md",
      "workflows/request.json",
    ]);
  });

  it("leaves out shared-context.md and squad.md when there's nothing to write", () => {
    const files = buildFiles(renderOk(baseSetup()));
    expect([...files.keys()]).toEqual(["agents/alpha.md", "agents/beta.md", "workflows/flow.json"]);
  });

  it("sorts every key in JSON", () => {
    expect(stableJson({ b: 1, a: { d: [{ z: 1, y: 2 }], c: 3 } })).toBe(
      '{\n  "a": {\n    "c": 3,\n    "d": [\n      {\n        "y": 2,\n        "z": 1\n      }\n    ]\n  },\n  "b": 1\n}\n',
    );
  });

  it("renders a large setup", () => {
    const files: Files = { ...baseSetup() };
    const ids: string[] = [];
    for (let index = 0; index < 300; index++) {
      const id = `agent-${index}`;
      ids.push(id);
      files[`agents/${id}.yaml`] = ALPHA.replace("id: alpha", `id: ${id}`).replace(
        "You're the Alpha.",
        "Long text. ".repeat(2000),
      );
    }
    files["targets/t/target.yaml"] =
      `id: t\nconnector: fake\nworkflows: [flow]\nagents: [alpha, beta, ${ids.join(", ")}]\n`;
    const rendered = renderOk(files);
    expect(rendered.agents).toHaveLength(302);
  });
});

/** A skill's folder, from the setup's root. */
const where = (dir: string): string =>
  dir.slice(dir.lastIndexOf("10xagents-")).replace(/^[^/]+\//, "");

describe("skills", () => {
  it("lists the setup's skills and the target's own, sorted, with the target's replacing the setup's", () => {
    const rendered = renderOk({
      ...baseSetup(),
      "skills/writing/SKILL.md": "setup\n",
      "skills/shared/SKILL.md": "setup\n",
      "targets/t/skills/shared/SKILL.md": "target\n",
      "targets/t/skills/alone/SKILL.md": "target\n",
      "skills/not-a-folder.md": "ignored\n",
    });
    expect(rendered.skills.map((skill) => [skill.name, where(skill.dir)])).toEqual([
      ["alone", "targets/t/skills/alone"],
      ["shared", "targets/t/skills/shared"],
      ["writing", "skills/writing"],
    ]);
  });

  it("is empty when the setup has none", () => {
    expect(renderOk(baseSetup()).skills).toEqual([]);
  });
});

/** Alpha, with `lines` under its `slots`, and the role and handback it needs. */
const alphaWith = (lines: string[]) => ALPHA.replace("slots:", ["slots:", ...lines].join("\n"));

describe("slot fragments", () => {
  const care = { "traits/care.md": "---\nsection: boundaries\n---\nCare.\n" };

  it("renders a trait listed before inline text first", () => {
    const rendered = renderOk({
      ...baseSetup(),
      ...care,
      "agents/alpha.yaml": alphaWith(["  boundaries:", "    - { trait: care }", "    - After."]),
    });
    expect(promptOf(rendered, "alpha")).toContain("## Boundaries\n\nCare.\n\nAfter.\n\n## What");
  });

  it("renders a string equal to a trait id as text", () => {
    const rendered = renderOk({
      ...baseSetup(),
      ...care,
      "agents/alpha.yaml": alphaWith(["  boundaries: [care]"]),
    });
    expect(promptOf(rendered, "alpha")).toContain("## Boundaries\n\ncare\n\n## What");
    expect(promptOf(rendered, "alpha")).not.toContain("Care.");
  });

  it("puts a trait in the slot it's listed in, whatever its section", () => {
    const rendered = renderOk({
      ...baseSetup(),
      ...care,
      "agents/alpha.yaml": alphaWith(["  how-you-work: [{ trait: care }]"]),
    });
    expect(promptOf(rendered, "alpha")).toContain("## How you work\n\nCare.\n\n## What");
    expect(promptOf(rendered, "alpha")).not.toContain("## Boundaries");
  });

  it("adds a target's traits to their section after every fragment of the agent", () => {
    const rendered = renderOk({
      ...baseSetup(),
      ...care,
      "traits/last.md": "---\nsection: boundaries\n---\nLast.\n",
      "agents/alpha.yaml": alphaWith(["  boundaries:", "    - First.", "    - { trait: care }"]),
      "targets/t/target.yaml": [
        "id: t",
        "connector: fake",
        "workflows: [flow]",
        "agents: [{ id: alpha, traits: [last] }, beta]",
        "",
      ].join("\n"),
    });
    expect(promptOf(rendered, "alpha")).toContain(
      "## Boundaries\n\nFirst.\n\nCare.\n\nLast.\n\n## What",
    );
  });

  it("gives a trait inside a list its params, defaults, override and agent fields", () => {
    const rendered = renderOk({
      ...baseSetup(),
      "traits/tone.md":
        "---\nsection: role\nparams: { voice: string, depth: { type: string, default: the code } }\n---\nWrite {{params.voice}}, against {{params.depth}}.\n",
      "agents/alpha.yaml": alphaWith([
        "  how-you-work:",
        "    - Before, by {{agent.name}}.",
        "    - { trait: tone, params: { voice: plain } }",
      ]),
      ...target(["overrides:", "  traits.tone: { append: more.md }"]),
      "targets/t/more.md": "More, for {{agent.name}}.\n",
    });
    expect(promptOf(rendered, "alpha")).toContain(
      "## How you work\n\nBefore, by Alpha.\n\nWrite plain, against the code.\n\nMore, for Alpha.\n\n## What",
    );
  });
});
