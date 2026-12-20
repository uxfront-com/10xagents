#!/usr/bin/env node
// A stand-in for the `multica` CLI. It keeps a workspace's state in the JSON file that
// FAKE_MULTICA_STATE names, answers the commands the connector runs, and logs every call with
// its working directory and its MULTICA_* variables.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const statePath = process.env.FAKE_MULTICA_STATE;
if (!statePath) {
  console.error("No server configured");
  process.exit(1);
}
const state = JSON.parse(readFileSync(statePath, "utf8"));
let args = process.argv.slice(2);
let profile = "";
if (args[0] === "--profile") {
  profile = args[1] ?? "";
  args = args.slice(2);
}
const json = args.at(-2) === "--output" && args.at(-1) === "json";
if (json) args = args.slice(0, -2);
const stdin = args.includes("--context-stdin") ? readFileSync(0, "utf8") : undefined;
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => key.startsWith("MULTICA_")),
);
state.calls.push({
  args,
  profile,
  cwd: process.cwd(),
  env,
  ...(stdin === undefined ? {} : { stdin }),
});

const save = () => writeFileSync(statePath, JSON.stringify(state, null, 2));
const out = (value) => {
  save();
  process.stdout.write(json ? JSON.stringify(value) : "ok\n");
  process.exit(0);
};
const fail = (message) => {
  save();
  console.error(message);
  process.exit(1);
};
const flag = (name) => {
  const index = args.indexOf(name);
  return index < 0 ? undefined : args[index + 1];
};
const command = args.slice(0, 3).join(" ");
for (const [prefix, message] of Object.entries(state.fail ?? {})) {
  if (command.startsWith(prefix)) fail(message);
}
if (state.profile !== undefined && profile !== state.profile) fail("No server configured");
const ws = state.workspace;
const scoped = () => {
  if (process.env.MULTICA_WORKSPACE_ID !== ws.id) fail("no workspace selected");
};
let ids = state.nextId ?? 1;
const newId = (kind) => {
  state.nextId = ++ids;
  return `${kind}-${ids}`;
};

/** The files of a stored (uncompressed) zip, by name. */
const unzip = (buffer) => {
  const files = new Map();
  let at = 0;
  while (buffer.readUInt32LE(at) === 0x04034b50) {
    const size = buffer.readUInt32LE(at + 18);
    const nameLength = buffer.readUInt16LE(at + 26);
    const extra = buffer.readUInt16LE(at + 28);
    const name = buffer.subarray(at + 30, at + 30 + nameLength).toString("utf8");
    const start = at + 30 + nameLength + extra;
    files.set(name, buffer.subarray(start, start + size).toString("utf8"));
    at = start + size;
  }
  return files;
};

const BUILT_IN = ["backlog", "todo", "in_progress", "in_review", "blocked", "done", "cancelled"];
const statusKeys = () => [...BUILT_IN, ...(state.statuses ?? []).map((status) => status.key)];

const [a, b, c] = args;
const agent = (id) => state.agents.find((item) => item.id === id) ?? fail(`no agent ${id}`);
const squad = (id) => state.squads.find((item) => item.id === id) ?? fail(`no squad ${id}`);

if (a === "workspace" && b === "list") out([{ id: ws.id, name: ws.name, slug: ws.slug }]);
if (a === "workspace" && b === "get") out({ id: ws.id, name: ws.name, context: ws.context });
if (a === "workspace" && b === "member" && c === "list") out(state.members);
if (a === "workspace" && b === "update") {
  ws.context = stdin;
  out({});
}
if (a === "skill" && b === "list") {
  scoped();
  out(state.skills.map(({ id, name }) => ({ id, name })));
}
if (a === "skill" && b === "get") {
  scoped();
  out(state.skills.find((skill) => skill.id === c) ?? fail(`no skill ${c}`));
}
if (a === "skill" && b === "import") {
  scoped();
  if (flag("--on-conflict") !== "overwrite") fail("conflict");
  const files = unzip(readFileSync(flag("--file")));
  const folder = [...files.keys()][0].split("/")[0];
  const read = (path) => files.get(`${folder}/${path}`);
  const name = /^name:\s*(.*)$/m.exec(read("SKILL.md") ?? "")?.[1]?.trim() ?? folder;
  const rest = [...files]
    .filter(([path]) => path !== `${folder}/SKILL.md`)
    .map(([path, content]) => ({ path: path.slice(folder.length + 1), content }));
  const existing = state.skills.find((skill) => skill.name === name);
  if (existing) Object.assign(existing, { content: read("SKILL.md"), files: rest });
  else state.skills.push({ id: newId("skill"), name, content: read("SKILL.md"), files: rest });
  out({});
}
if (a === "agent" && b === "list") {
  scoped();
  out(state.agents.map(({ id, name }) => ({ id, name })));
}
if (a === "agent" && b === "get") {
  scoped();
  out(agent(c));
}
if (a === "runtime" && b === "list") {
  scoped();
  out(state.runtimes ?? []);
}
if (a === "agent" && b === "update") {
  scoped();
  const target = agent(c);
  // As Multica does, refuse the whole update when the runtime the agent ends on takes no thinking
  // level and the agent would keep or get one.
  const runtimeId = flag("--runtime-id") ?? target.runtime_id;
  const runtime = (state.runtimes ?? []).find((item) => item.id === runtimeId);
  if (flag("--runtime-id") !== undefined && !runtime) fail(`no runtime ${runtimeId}`);
  if (runtime?.thinking === false && (flag("--thinking-level") ?? target.thinking_level)) {
    fail(`runtime "${runtime.provider}" does not support a per-agent reasoning effort`);
  }
  for (const [option, field] of [
    ["--instructions", "instructions"],
    ["--runtime-id", "runtime_id"],
    ["--description", "description"],
    ["--model", "model"],
    ["--thinking-level", "thinking_level"],
    ["--max-concurrent-tasks", "max_concurrent_tasks"],
  ]) {
    const value = flag(option);
    if (value !== undefined)
      target[field] = field === "max_concurrent_tasks" ? Number(value) : value;
  }
  out({});
}
if (a === "agent" && b === "skills" && c === "add") {
  scoped();
  const target = agent(args[3]);
  for (const id of flag("--skill-ids").split(",")) {
    const skill = state.skills.find((item) => item.id === id) ?? fail(`no skill ${id}`);
    target.skills.push({ id, name: skill.name, enabled: true });
  }
  out({});
}
if (a === "squad" && b === "list") {
  scoped();
  out(state.squads.map(({ id, name }) => ({ id, name })));
}
if (a === "squad" && b === "get") {
  scoped();
  const { members: _members, ...rest } = squad(c);
  out(rest);
}
if (a === "squad" && b === "member" && c === "list") {
  scoped();
  out(squad(args[3]).members);
}
if (a === "squad" && b === "member" && c === "add") {
  scoped();
  squad(args[3]).members.push({
    member_id: flag("--member-id"),
    member_type: flag("--type"),
    role: flag("--role"),
  });
  out({});
}
if (a === "squad" && b === "member" && c === "set-role") {
  scoped();
  const member = squad(args[3]).members.find((item) => item.member_id === flag("--member-id"));
  member.role = flag("--role");
  out({});
}
if (a === "squad" && b === "update") {
  scoped();
  const target = squad(c);
  if (flag("--instructions") !== undefined) target.instructions = flag("--instructions");
  if (flag("--leader") !== undefined) target.leader_id = flag("--leader");
  out({});
}
if (a === "workflow" && b === "list") {
  scoped();
  if (state.noWorkflowCommand) fail('Error: unknown command "workflow" for "multica"');
  out(state.workflows.map(({ id, is_default }) => ({ id, is_default })));
}
if (a === "workflow" && b === "get") {
  scoped();
  out(state.workflows.find((item) => item.id === c) ?? fail(`no workflow ${c}`));
}
if (a === "workflow" && b === "update") {
  scoped();
  const workflow = state.workflows.find((item) => item.id === c) ?? fail(`no workflow ${c}`);
  const steps = JSON.parse(readFileSync(flag("--steps-file"), "utf8"));
  state.statuses ??= [];
  const written = steps.map((step) => {
    let key = step.status_key;
    if (!key) {
      const { name } = step.new_status;
      const found = state.statuses.find((status) => status.name === name);
      key = found?.key ?? name.toLowerCase().replace(/\s+/g, "_");
      if (!found) state.statuses.push({ key, name, category: step.new_status.category });
    }
    for (const move of [step.next_status_key, step.back_status_key]) {
      if (move && !statusKeys().includes(move)) fail(`unknown status ${move}`);
    }
    return {
      status_key: key,
      handler: step.handler ?? null,
      instructions: step.instructions ?? "",
      next_status_key: step.next_status_key ?? null,
      back_status_key: step.back_status_key ?? null,
    };
  });
  workflow.steps = written;
  out({ id: workflow.id, steps: written });
}
// What `bench` reads: issues, their runs, timelines and comments, and attachments.
if (a === "issue" && b === "list") {
  scoped();
  const offset = Number(flag("--offset") ?? 0);
  const limit = Number(flag("--limit") ?? 100);
  const issues = state.issues ?? [];
  out({ issues: issues.slice(offset, offset + limit), has_more: offset + limit < issues.length });
}
if (a === "issue" && b === "runs") {
  scoped();
  out(state.runs?.[c] ?? []);
}
if (a === "issue" && b === "timeline") {
  scoped();
  if (state.noTimeline) fail('Error: unknown command "timeline" for "multica issue"');
  const action = flag("--action");
  const entries = (state.timelines?.[c] ?? []).filter((e) => !action || e.action === action);
  if (state.truncated?.[c]) {
    process.stderr.write(`warning: timeline truncated by the server cap (${state.truncated[c]})\n`);
  }
  out(entries);
}
if (a === "issue" && b === "comment" && c === "list") {
  scoped();
  out(state.comments?.[args[3]] ?? []);
}
if (a === "attachment" && b === "download") {
  scoped();
  const attachment = state.attachments?.[c] ?? fail(`no attachment ${c}`);
  const path = join(flag("-o"), attachment.filename);
  writeFileSync(path, attachment.text);
  save();
  process.stdout.write(JSON.stringify({ path }));
  process.exit(0);
}
// Autopilots, with the shapes multica prints: `list` and `trigger-list` wrap their rows, and
// `get` gives the autopilot beside its triggers. `delete` and `trigger-delete` take no --output.
state.autopilots ??= [];
const autopilot = (id) =>
  state.autopilots.find((item) => item.id === id) ?? fail(`no autopilot ${id}`);
const trigger = (pilot, id) =>
  pilot.triggers.find((item) => item.id === id) ?? fail(`no trigger ${id}`);
const noOutput = () => {
  if (json) fail("Error: unknown flag: --output");
};
const assignee = () => {
  const name = flag("--agent");
  if (name !== undefined) {
    const found = state.agents.find((item) => item.id === name || item.name === name);
    return found ? { assignee_type: "agent", assignee_id: found.id } : fail(`no agent ${name}`);
  }
  const squadId = flag("--squad-id");
  if (squadId !== undefined) return { assignee_type: "squad", assignee_id: squad(squadId).id };
  return undefined;
};
const MODES = ["create_issue", "run_only"];
const fields = (pilot) => {
  const { triggers: _triggers, ...rest } = pilot;
  return rest;
};
if (a === "autopilot" && b === "list") {
  scoped();
  out({ autopilots: state.autopilots.map(fields), total: state.autopilots.length });
}
if (a === "autopilot" && b === "get") {
  scoped();
  const pilot = autopilot(c);
  out({ autopilot: fields(pilot), triggers: pilot.triggers });
}
if (a === "autopilot" && b === "trigger-list") {
  scoped();
  const { triggers } = autopilot(c);
  out({ triggers, total: triggers.length });
}
if (a === "autopilot" && b === "create") {
  scoped();
  const mode = flag("--mode");
  if (!flag("--title")) fail("--title is required");
  if (!MODES.includes(mode)) fail("--mode must be create_issue or run_only");
  const who = assignee() ?? fail("--agent, --squad, or --squad-id is required");
  const pilot = {
    id: newId("autopilot"),
    title: flag("--title"),
    description: flag("--description") ?? "",
    ...who,
    status: "active",
    execution_mode: mode,
    issue_title_template: flag("--issue-title-template") ?? null,
    triggers: [],
  };
  state.autopilots.push(pilot);
  out(fields(pilot));
}
if (a === "autopilot" && b === "update") {
  scoped();
  const pilot = autopilot(c);
  const who = assignee();
  if (who) Object.assign(pilot, who);
  for (const [option, field] of [
    ["--title", "title"],
    ["--description", "description"],
    ["--mode", "execution_mode"],
    ["--issue-title-template", "issue_title_template"],
    ["--status", "status"],
  ]) {
    const value = flag(option);
    if (value !== undefined) pilot[field] = value;
  }
  out(fields(pilot));
}
if (a === "autopilot" && b === "delete") {
  scoped();
  noOutput();
  autopilot(c);
  state.autopilots = state.autopilots.filter((item) => item.id !== c);
  out({});
}
if (a === "autopilot" && b === "trigger-add") {
  scoped();
  const pilot = autopilot(c);
  if (flag("--kind") !== "schedule" || !flag("--cron"))
    fail("--cron is required for --kind schedule");
  const added = {
    id: newId("trigger"),
    kind: "schedule",
    enabled: true,
    cron_expression: flag("--cron"),
    timezone: flag("--timezone") ?? "UTC",
    label: null,
  };
  pilot.triggers.push(added);
  out(added);
}
if (a === "autopilot" && b === "trigger-update") {
  scoped();
  const found = trigger(autopilot(c), args[3]);
  // As cobra does, `--enabled` alone is true, and `--enabled=false` is false.
  const enabled = args.find((arg) => arg === "--enabled" || arg.startsWith("--enabled="));
  if (flag("--cron") === undefined && flag("--timezone") === undefined && !enabled) {
    fail("no fields to update");
  }
  if (flag("--cron") !== undefined) found.cron_expression = flag("--cron");
  if (flag("--timezone") !== undefined) found.timezone = flag("--timezone");
  if (enabled) found.enabled = enabled !== "--enabled=false";
  out(found);
}
if (a === "autopilot" && b === "trigger-delete") {
  scoped();
  noOutput();
  const pilot = autopilot(c);
  trigger(pilot, args[3]);
  pilot.triggers = pilot.triggers.filter((item) => item.id !== args[3]);
  out({});
}
if (a === "project" && b === "list") {
  scoped();
  out(state.projects);
}
fail(`unknown command "${args.join(" ")}"`);
