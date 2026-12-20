import { describe, expect, it } from "vitest";

import { buildFiles } from "../src/build.ts";
import type { Files } from "./helpers.ts";
import { baseSetup, errorsOf, renderOk } from "./helpers.ts";

/** An automation file: its frontmatter lines, then `prompt`. */
const automationFile = (lines: string[], prompt = "Check what changed, {{vars.owner}}.\n") =>
  ["---", ...lines, "---", "", prompt].join("\n");

const DAILY = [
  "title: Daily check",
  "agent: alpha",
  "mode: run_only",
  "schedules:",
  '  - cron: "0 18 * * *"',
];

/** The base setup with `files`, and a target that lists `entries` as its automations. */
const withAutomations = (entries: string[], files: Files): Files => ({
  ...baseSetup(),
  "targets/t/target.yaml": [
    "id: t",
    "connector: fake",
    "workflows: [flow]",
    "agents: [alpha, beta]",
    "vars: { owner: Sam }",
    "squads: { crew: { name: Crew, leader: alpha, members: [beta] } }",
    "automations:",
    ...entries.map((entry) => `  - ${entry}`),
    "",
  ].join("\n"),
  ...files,
});

/** The errors of a target that lists `daily`, whose file has `lines` and `prompt`. */
const dailyErrors = (lines: string[], prompt?: string): string[] =>
  errorsOf(withAutomations(["daily"], { "automations/daily.md": automationFile(lines, prompt) }));

describe("automations", () => {
  it("renders an automation with its schedule, in UTC by default, and its prompt", () => {
    const rendered = renderOk(
      withAutomations(["daily"], { "automations/daily.md": automationFile(DAILY) }),
    );
    expect(rendered.automations).toEqual([
      {
        id: "daily",
        title: "Daily check",
        assignee: { agent: "alpha" },
        mode: "run_only",
        schedules: [{ cron: "0 18 * * *", timezone: "UTC" }],
        prompt: "Check what changed, Sam.",
      },
    ]);
  });

  it("replaces an automation's schedules with the target's", () => {
    const rendered = renderOk(
      withAutomations(
        ["{ id: daily, schedules: [{ cron: '0  17 * * 1-5', timezone: Europe/Bucharest }] }"],
        { "automations/daily.md": automationFile(DAILY) },
      ),
    );
    expect(rendered.automations[0]?.schedules).toEqual([
      { cron: "0 17 * * 1-5", timezone: "Europe/Bucharest" },
    ]);
  });

  it("renders an automation a squad runs, with its issue title", () => {
    const rendered = renderOk(
      withAutomations(["daily"], {
        "automations/daily.md": automationFile([
          "title: Daily check",
          "squad: crew",
          "mode: create_issue",
          'issue_title: "Daily check {{date}}"',
          "schedules: [{ cron: '0 18 * * *' }]",
        ]),
      }),
    );
    expect(rendered.automations[0]).toMatchObject({
      assignee: { squad: "crew" },
      mode: "create_issue",
      issueTitle: "Daily check {{date}}",
    });
  });

  it("gives a target that lists no automations none", () => {
    expect(renderOk(baseSetup()).automations).toEqual([]);
  });

  it("builds automations/<id>.md, with the settings as frontmatter, then the prompt", () => {
    const rendered = renderOk(
      withAutomations(["daily"], { "automations/daily.md": automationFile(DAILY) }),
    );
    expect(buildFiles(rendered).get("automations/daily.md")).toBe(
      [
        "---",
        "assignee:",
        "  agent: alpha",
        "mode: run_only",
        "schedules:",
        "  - cron: 0 18 * * *",
        "    timezone: UTC",
        "title: Daily check",
        "---",
        "",
        "Check what changed, Sam.",
      ].join("\n"),
    );
  });

  it("refuses an automation with a bad cron", () => {
    expect(dailyErrors([...DAILY.slice(0, -1), '  - cron: "0 18 * *"'])).toEqual([
      "automations/daily.md: schedules[0].cron: must be five fields: minute, hour, day of month, month and day of week",
    ]);
  });

  it("refuses an automation with a bad timezone", () => {
    expect(dailyErrors([...DAILY, "    timezone: Mars/Olympus"])).toEqual([
      "automations/daily.md: schedules[0].timezone: must be a time zone, like UTC or Europe/Bucharest",
    ]);
  });

  it("refuses an automation's timezone as an offset, or in the wrong case", () => {
    for (const zone of ["+02:00", "europe/bucharest", ""]) {
      expect(dailyErrors([...DAILY, `    timezone: "${zone}"`])).toEqual([
        "automations/daily.md: schedules[0].timezone: must be a time zone, like UTC or Europe/Bucharest",
      ]);
    }
  });

  it("refuses an automation with no schedule", () => {
    expect(dailyErrors([...DAILY.slice(0, -2), "schedules: []"])).toEqual([
      "automations/daily.md: schedules: must list at least one schedule",
    ]);
  });

  it("refuses a bad cron in a target's automation schedules, at its field", () => {
    expect(
      errorsOf(
        withAutomations(["{ id: daily, schedules: [{ cron: often }] }"], {
          "automations/daily.md": automationFile(DAILY),
        }),
      ),
    ).toEqual([
      "targets/t/target.yaml: automations[0].schedules[0].cron: must be five fields: minute, hour, day of month, month and day of week",
    ]);
  });

  it("refuses an automation with both agent and squad", () => {
    expect(dailyErrors([...DAILY, "squad: crew"])).toEqual([
      "automations/daily.md: agent: must name one assignee: agent or squad, not both or neither",
    ]);
  });

  it("refuses an automation with neither agent nor squad", () => {
    expect(dailyErrors(DAILY.filter((line) => !line.startsWith("agent")))).toEqual([
      "automations/daily.md: agent: must name one assignee: agent or squad, not both or neither",
    ]);
  });

  it("refuses an automation whose agent the target lacks", () => {
    expect(dailyErrors(DAILY.map((line) => line.replace("alpha", "gamma")))).toEqual([
      "automations/daily.md: agent: gamma is not one of target t's agents",
    ]);
  });

  it("refuses an automation whose squad the target lacks", () => {
    expect(dailyErrors(DAILY.map((line) => line.replace("agent: alpha", "squad: band")))).toEqual([
      "automations/daily.md: squad: band is not one of target t's squads",
    ]);
  });

  it("refuses two automations that share a title", () => {
    expect(
      errorsOf(
        withAutomations(["daily", "nightly"], {
          "automations/daily.md": automationFile(DAILY),
          "automations/nightly.md": automationFile(DAILY),
        }),
      ),
    ).toEqual(["automations/nightly.md: title: Daily check is also the title of automation daily"]);
  });

  it("refuses an automation's issue_title without create_issue", () => {
    expect(dailyErrors([...DAILY, "issue_title: Daily"])).toEqual([
      "automations/daily.md: issue_title: only works with mode: create_issue",
    ]);
  });

  it("refuses an automation's issue_title with a reference other than {{date}}", () => {
    const lines = DAILY.map((line) => line.replace("run_only", "create_issue"));
    expect(dailyErrors([...lines, 'issue_title: "{{vars.owner}} on {{ date }}"'])).toEqual([
      "automations/daily.md: issue_title: can only use {{date}}, and has {{vars.owner}}",
    ]);
  });

  it("refuses an automation with an empty prompt", () => {
    expect(dailyErrors(DAILY, "\n")).toEqual([
      "automations/daily.md: body: is empty: the prompt is what each run is asked",
    ]);
  });

  it("refuses an automation with a bad mode", () => {
    expect(dailyErrors(DAILY.map((line) => line.replace("run_only", "sometimes")))).toEqual([
      "automations/daily.md: mode: must be create_issue or run_only",
    ]);
  });

  it("refuses an unknown automation id", () => {
    expect(errorsOf(withAutomations(["nope"], {}))).toEqual([
      "targets/t/target.yaml: automations[0]: no automation nope in automations/",
    ]);
  });

  it("refuses an automation the target lists twice", () => {
    expect(
      errorsOf(
        withAutomations(["daily", "daily"], { "automations/daily.md": automationFile(DAILY) }),
      ),
    ).toEqual(["targets/t/target.yaml: automations[1]: lists daily twice"]);
  });

  it("reports a broken automation file once, not again as unknown in the target", () => {
    expect(dailyErrors(["title: Daily check"])).toEqual([
      "automations/daily.md: mode: is required",
      "automations/daily.md: schedules: is required",
    ]);
  });
});
