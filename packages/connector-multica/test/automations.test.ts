import { execFileSync } from "node:child_process";

import { describe, expect, it } from "vitest";

import type { Files, FakeState } from "./helpers.ts";
import {
  baseFiles,
  FAKE,
  fake,
  freshState,
  planWith,
  render,
  summaries,
  syncWith,
  toApply,
} from "./helpers.ts";

const PROMPT = "Look at what changed today.";
const MARK = "<!-- 10xagents: t/daily -->";

/** An automation file: `lines` of frontmatter, then `prompt`. */
const automationFile = (lines: string[], prompt = PROMPT) =>
  ["---", ...lines, "---", "", prompt, ""].join("\n");

const DAILY = [
  "title: Daily check",
  "agent: alpha",
  "mode: run_only",
  "schedules:",
  '  - { cron: "0 18 * * *" }',
  '  - { cron: "0 6 * * 1", timezone: Europe/Bucharest }',
];

/** The base files, with `automations/<id>.md` for each of `automations`, all listed by target t. */
const withAutomations = (automations: Record<string, string>, target = "t"): Files => {
  const files = baseFiles();
  return {
    ...files,
    ...Object.fromEntries(
      Object.entries(automations).map(([id, text]) => [`automations/${id}.md`, text]),
    ),
    "targets/t/target.yaml": `${(files["targets/t/target.yaml"] ?? "").replace("id: t", `id: ${target}`)}automations: [${Object.keys(automations).join(", ")}]\n`,
  };
};

type Autopilot = NonNullable<FakeState["autopilots"]>[number];
type Trigger = Autopilot["triggers"][number];

const schedule = (id: string, cron: string, timezone = "UTC", enabled = true): Trigger => ({
  id,
  kind: "schedule",
  enabled,
  cron_expression: cron,
  timezone,
  label: null,
});

/** A live autopilot, as the sync would leave the daily check, with `changes`. */
const synced = (changes: Partial<Autopilot> = {}): Autopilot => ({
  id: "ap-1",
  title: "Daily check",
  description: `${PROMPT}\n\n${MARK}`,
  assignee_type: "agent",
  assignee_id: "ag-alpha",
  status: "active",
  execution_mode: "run_only",
  issue_title_template: null,
  triggers: [schedule("tr-1", "0 18 * * *"), schedule("tr-2", "0 6 * * 1", "Europe/Bucharest")],
  ...changes,
});

const withAutopilots = (autopilots: Autopilot[]): FakeState => ({ ...freshState(), autopilots });

/** The automation changes only, as their summaries. */
const automationSummaries = (changes: Parameters<typeof summaries>[0]) =>
  summaries(changes.filter((change) => change.kind === "automation"));

/** The `autopilot` calls that write, as their arguments. */
const autopilotWrites = (writes: string[]) =>
  writes.filter((line) => line.startsWith("autopilot "));

describe("automations as autopilots", () => {
  it("creates an automation's autopilot, assigned by id, with its marker and one trigger per schedule", async () => {
    const rendered = render(withAutomations({ daily: automationFile(DAILY) }));
    const multica = fake();
    const { changes, failed } = await syncWith(rendered, multica.env);
    expect(failed).toEqual([]);
    expect(automationSummaries(changes)).toEqual(["+ Daily check (new)"]);
    const id = multica.state().autopilots?.[0]?.id ?? "";
    const [first, second] = multica.state().autopilots?.[0]?.triggers ?? [];
    expect(autopilotWrites(multica.writes())).toEqual([
      `autopilot create --title Daily check --description ${PROMPT}\n\n${MARK} --agent ag-alpha --mode run_only`,
      `autopilot trigger-add ${id} --kind schedule --cron 0 18 * * * --timezone UTC`,
      `autopilot trigger-add ${id} --kind schedule --cron 0 6 * * 1 --timezone Europe/Bucharest`,
    ]);
    expect(multica.state().autopilots).toEqual([
      {
        id,
        title: "Daily check",
        description: `${PROMPT}\n\n${MARK}`,
        assignee_type: "agent",
        assignee_id: "ag-alpha",
        status: "active",
        execution_mode: "run_only",
        issue_title_template: null,
        triggers: [
          schedule(first?.id ?? "", "0 18 * * *"),
          schedule(second?.id ?? "", "0 6 * * 1", "Europe/Bucharest"),
        ],
      },
    ]);

    // A second plan has nothing left for the automation.
    const again = await planWith(rendered, multica.env);
    expect(automationSummaries(again.changes)).toEqual([]);
  });

  it("creates an automation a squad runs, by the squad's id, with its issue title", async () => {
    const rendered = render(
      withAutomations({
        daily: automationFile([
          "title: Daily check",
          "squad: squad",
          "mode: create_issue",
          'issue_title: "Daily {{date}}"',
          'schedules: [{ cron: "0 18 * * *" }]',
        ]),
      }),
    );
    const multica = fake();
    const { failed } = await syncWith(rendered, multica.env);
    expect(failed).toEqual([]);
    expect(autopilotWrites(multica.writes())[0]).toBe(
      `autopilot create --title Daily check --description ${PROMPT}\n\n${MARK} --squad-id sq-1 --mode create_issue --issue-title-template Daily {{date}}`,
    );
    expect(multica.state().autopilots?.[0]).toMatchObject({
      assignee_type: "squad",
      assignee_id: "sq-1",
      issue_title_template: "Daily {{date}}",
    });
    expect(automationSummaries((await planWith(rendered, multica.env)).changes)).toEqual([]);
  });

  it("updates an automation's changed prompt, with a diff", async () => {
    const rendered = render(withAutomations({ daily: automationFile(DAILY, "Look again.") }));
    const multica = fake(withAutopilots([synced()]));
    const { changes, failed } = await syncWith(rendered, multica.env);
    expect(failed).toEqual([]);
    const [update] = changes.filter((change) => change.kind === "automation");
    expect(update?.summary).toBe("~ Daily check prompt (1 line differs)");
    expect(update?.diff).toContain(`-${PROMPT}`);
    expect(autopilotWrites(multica.writes())).toEqual([
      `autopilot update ap-1 --description Look again.\n\n${MARK}`,
    ]);
  });

  it("updates an automation's changed assignee, mode and issue title, and passes --output json", async () => {
    const rendered = render(
      withAutomations({
        daily: automationFile(
          DAILY.map((line) =>
            line.replace("alpha", "beta").replace("run_only", "create_issue"),
          ).concat("issue_title: Daily"),
        ),
      }),
    );
    const multica = fake(withAutopilots([synced()]));
    const { changes, failed } = await syncWith(rendered, multica.env);
    expect(failed).toEqual([]);
    expect(automationSummaries(changes)).toEqual([
      "~ Daily check assignee, mode: run_only → create_issue, issue title:  → Daily",
    ]);
    const call = multica
      .calls()
      .find((one) => one.args.slice(0, 2).join(" ") === "autopilot update");
    expect(call?.args).toEqual([
      "autopilot",
      "update",
      "ap-1",
      "--agent",
      "ag-beta",
      "--mode",
      "create_issue",
      "--issue-title-template",
      "Daily",
    ]);
    expect(multica.state().autopilots?.[0]).toMatchObject({
      assignee_id: "ag-beta",
      execution_mode: "create_issue",
      issue_title_template: "Daily",
    });
  });

  it("updates an automation's changed cron or timezone with only the flags that change", async () => {
    const rendered = render(
      withAutomations({
        daily: automationFile([
          ...DAILY.slice(0, 4),
          '  - { cron: "30 18 * * *" }',
          '  - { cron: "0 6 * * 1", timezone: UTC }',
        ]),
      }),
    );
    const multica = fake(withAutopilots([synced()]));
    const { changes, failed } = await syncWith(rendered, multica.env);
    expect(failed).toEqual([]);
    expect(automationSummaries(changes)).toEqual([
      "~ Daily check schedule: 0 18 * * * (UTC) → 30 18 * * * (UTC)",
      "~ Daily check schedule: 0 6 * * 1 (Europe/Bucharest) → 0 6 * * 1 (UTC)",
    ]);
    expect(autopilotWrites(multica.writes())).toEqual([
      "autopilot trigger-update ap-1 tr-1 --cron 30 18 * * *",
      "autopilot trigger-update ap-1 tr-2 --timezone UTC",
    ]);
  });

  it("keeps a disabled trigger off when an automation's cron changes, with --enabled=false", async () => {
    const rendered = render(
      withAutomations({
        daily: automationFile([...DAILY.slice(0, 4), '  - { cron: "0 19 * * *" }']),
      }),
    );
    const multica = fake(
      withAutopilots([synced({ triggers: [schedule("tr-1", "0 18 * * *", "UTC", false)] })]),
    );
    const { failed } = await syncWith(rendered, multica.env);
    expect(failed).toEqual([]);
    expect(autopilotWrites(multica.writes())).toEqual([
      "autopilot trigger-update ap-1 tr-1 --cron 0 19 * * * --enabled=false",
    ]);
    expect(multica.state().autopilots?.[0]?.triggers).toEqual([
      schedule("tr-1", "0 19 * * *", "UTC", false),
    ]);
  });

  it("adds and deletes an automation's schedule triggers, deleting without --output", async () => {
    const one = render(
      withAutomations({
        daily: automationFile([...DAILY.slice(0, 4), '  - { cron: "0 18 * * *" }']),
      }),
    );
    const multica = fake(withAutopilots([synced()]));
    const removed = await syncWith(one, multica.env);
    expect(removed.failed).toEqual([]);
    expect(automationSummaries(removed.changes)).toEqual([
      "- Daily check schedule: 0 6 * * 1 (Europe/Bucharest)",
    ]);
    expect(multica.calls().find((call) => call.args[1] === "trigger-delete")?.args).toEqual([
      "autopilot",
      "trigger-delete",
      "ap-1",
      "tr-2",
    ]);

    const two = render(withAutomations({ daily: automationFile(DAILY) }));
    const added = await syncWith(two, multica.env);
    expect(added.failed).toEqual([]);
    expect(automationSummaries(added.changes)).toEqual([
      "+ Daily check schedule: 0 6 * * 1 (Europe/Bucharest)",
    ]);
    expect(automationSummaries((await planWith(two, multica.env)).changes)).toEqual([]);
  });

  it("reports a failed trigger of a new automation, and adds it on the next sync", async () => {
    const rendered = render(withAutomations({ daily: automationFile(DAILY) }));
    const multica = fake({ ...freshState(), fail: { "autopilot trigger-add": "server down" } });
    const first = await syncWith(rendered, multica.env);
    expect(first.failed.map(({ change, message }) => `${change.summary}: ${message}`)).toEqual([
      expect.stringMatching(
        /^\+ Daily check \(new\): multica autopilot trigger-add \S+: server down$/,
      ),
    ]);
    multica.set((state) => {
      delete state.fail;
    });
    const second = await syncWith(rendered, multica.env);
    expect(second.failed).toEqual([]);
    expect(automationSummaries(second.changes)).toEqual([
      "+ Daily check schedule: 0 18 * * * (UTC)",
      "+ Daily check schedule: 0 6 * * 1 (Europe/Bucharest)",
    ]);
    expect(multica.state().autopilots).toHaveLength(1);
  });

  it("leaves an automation's webhook triggers and paused status alone", async () => {
    const webhook: Trigger = {
      ...schedule("tr-9", "", "UTC"),
      kind: "webhook",
      cron_expression: null,
      timezone: null,
    };
    const multica = fake(
      withAutopilots([synced({ status: "paused", triggers: [webhook, ...synced().triggers] })]),
    );
    const { changes } = await planWith(
      render(withAutomations({ daily: automationFile(DAILY) })),
      multica.env,
    );
    expect(automationSummaries(changes)).toEqual([]);
  });

  it("holds back an automation whose agent or squad the workspace lacks, with a ! line", async () => {
    const state = freshState();
    state.agents = state.agents.filter((agent) => agent.name !== "Alpha");
    state.squads = [];
    const rendered = render(
      withAutomations({
        daily: automationFile(DAILY),
        crew: automationFile([
          "title: Crew check",
          "squad: squad",
          "mode: run_only",
          'schedules: [{ cron: "0 18 * * *" }]',
        ]),
      }),
    );
    const { changes } = await planWith(rendered, fake(state).env);
    const automations = changes.filter((change) => change.kind === "automation");
    expect(summaries(automations)).toEqual([
      "! Daily check: agent Alpha: no agent with this name; create it first",
      "! Crew check: squad Crew: no squad with this name; create it first",
    ]);
    expect(automations.every((change) => change.manual)).toBe(true);
  });

  it("deletes only this target's autopilot for an automation it drops, without --output", async () => {
    const handMade = synced({ id: "ap-2", title: "Weekly", description: "By hand." });
    const otherTarget = synced({
      id: "ap-3",
      description: `${PROMPT}\n\n<!-- 10xagents: u/daily -->`,
    });
    const multica = fake(withAutopilots([synced(), handMade, otherTarget]));
    const { changes, failed } = await syncWith(render(baseFiles()), multica.env);
    expect(failed).toEqual([]);
    expect(automationSummaries(changes)).toEqual(["- Daily check"]);
    expect(multica.calls().find((call) => call.args[1] === "delete")?.args).toEqual([
      "autopilot",
      "delete",
      "ap-1",
    ]);
    expect(multica.state().autopilots?.map((autopilot) => autopilot.id)).toEqual(["ap-2", "ap-3"]);
  });

  it("adopts an unmarked autopilot with an automation's title, adding the marker, not a duplicate", async () => {
    const multica = fake(withAutopilots([synced({ description: PROMPT })]));
    const rendered = render(withAutomations({ daily: automationFile(DAILY) }));
    const { changes, failed } = await syncWith(rendered, multica.env);
    expect(failed).toEqual([]);
    expect(automationSummaries(changes)).toEqual(["~ Daily check prompt (2 lines differ)"]);
    expect(multica.state().autopilots?.map((autopilot) => autopilot.description)).toEqual([
      `${PROMPT}\n\n${MARK}`,
    ]);
  });

  it("leaves another target's autopilot with an automation's title alone, with a ! line", async () => {
    const other = synced({ description: `${PROMPT}\n\n<!-- 10xagents: u/daily -->` });
    const multica = fake(withAutopilots([other]));
    const { changes } = await planWith(
      render(withAutomations({ daily: automationFile(DAILY) })),
      multica.env,
    );
    expect(automationSummaries(changes)).toEqual([
      "! Daily check: an autopilot with this title belongs to target u; left alone, so rename one of them",
    ]);
    expect(toApply(changes).filter((change) => change.kind === "automation")).toEqual([]);
  });

  it("finds an automation's autopilot by its marker when its title changed", async () => {
    const multica = fake(withAutopilots([synced({ title: "Old title" })]));
    const { changes, failed } = await syncWith(
      render(withAutomations({ daily: automationFile(DAILY) })),
      multica.env,
    );
    expect(failed).toEqual([]);
    expect(automationSummaries(changes)).toEqual(["~ Daily check title: Old title → Daily check"]);
    expect(multica.state().autopilots?.map((autopilot) => autopilot.title)).toEqual([
      "Daily check",
    ]);
  });

  it("skips archived autopilots, so an automation gets a new one", async () => {
    const multica = fake(withAutopilots([synced({ status: "archived" })]));
    const { changes } = await planWith(
      render(withAutomations({ daily: automationFile(DAILY) })),
      multica.env,
    );
    expect(automationSummaries(changes)).toEqual(["+ Daily check (new)"]);
  });

  it("says when the multica CLI has no autopilots, only for a target with automations", async () => {
    const state = freshState();
    state.fail = { "autopilot list": 'Error: unknown command "autopilot" for "multica"' };
    const without = await planWith(render(baseFiles()), fake(state).env);
    expect(automationSummaries(without.changes)).toEqual([]);
    const withOne = await planWith(
      render(withAutomations({ daily: automationFile(DAILY) })),
      fake(state).env,
    );
    expect(automationSummaries(withOne.changes)).toEqual([
      "! this multica CLI or server has no autopilots: update it",
    ]);
  });

  it("has a fake multica that refuses --output on automation deletes, as multica does", () => {
    const multica = fake(withAutopilots([synced()]));
    for (const args of [
      ["autopilot", "delete", "ap-1", "--output", "json"],
      ["autopilot", "trigger-delete", "ap-1", "tr-1", "--output", "json"],
    ]) {
      expect(() =>
        execFileSync(FAKE, ["--profile", "p1", ...args], {
          env: { ...multica.env, MULTICA_WORKSPACE_ID: "ws-1" },
          stdio: "pipe",
        }),
      ).toThrow(/unknown flag: --output/);
    }
  });
});
