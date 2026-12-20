# 10xagents

## 1.1.0

### Minor Changes

- d4b43b1: Add automations: a prompt that an agent or a squad runs on a schedule. A setup declares each one in `automations/<id>.md`, with its title, assignee, mode, optional issue title and schedules as frontmatter, and a target lists the ones it runs under `automations`, as an id or as `{ id, schedules }` to change the schedule there. `validate` checks every field, `build` writes `automations/<id>.md`, and `RenderedSetup` gains `automations`, with the new `RenderedAutomation` type. Connectors declare it with the optional `automations` capability, which `connectors` now prints, and a target that lists automations fails on a connector without it. The Multica connector has it: `plan` and `sync` now create, update and delete autopilots with their schedule triggers, deleting only the ones they marked as this target's, and leave webhook triggers, paused autopilots and disabled triggers as they are.

## 1.0.0

### Major Changes

- 830f1cb: Replace an agent's `sections` and `traits` with `slots`, where each slot is one string or a list of fragments rendered in order. In a list, a string is always text and `{ id: <trait-id>, params }` is always a reference to an opt-in trait, so a trait can now come before the agent's own text and lands in the slot it's listed in. A target's `agents[].traits` is unchanged, and its traits still go to their `section:` slot after the agent's own fragments. `validate` reports a bad fragment at its index, like `slots.boundaries[1]`, the exported `Agent` type has `slots`, and the new `SlotFragment` type describes one fragment. **Breaking:** move each `sections.<id>` text to `slots.<id>`, and add each agent trait as `{ id: <trait-id> }` to the list of the slot its `section:` names:

  ```yaml
  # Before
  sections:
    role: You're the Planner.
    handback: A plan.
  traits:
    - plan-from-code
    - { id: tone, params: { formal: false } }

  # After
  slots:
    role: You're the Planner.
    how-you-work:
      - { id: plan-from-code }
      - { id: tone, params: { formal: false } }
    handback: A plan.
  ```

## 0.8.0

### Minor Changes

- 2ea2e7d: Add `runtime` to a target's entry for an agent, and make a model's `thinking` optional, so a setup can run an agent on another agent CLI, including one with no thinking level. `runtime` names where the agent runs in that target, alone or with `traits` and `model`, and `build` writes it with the agent's settings. The Multica connector's `plan` and `sync` match it against a runtime's id, name or provider, and move the agent there in the same update as its model. An agent already on a matching runtime stays there, the only runtime online is taken when several match, and no match, or several still, is a `!` line that holds the agent's model back. A `model` with no `thinking` sends no thinking level and clears the one the live agent has, since Multica refuses one on a runtime with no reasoning control. `RenderedAgent` gets an optional `runtime`, and `MulticaLive` gets `runtimes` and a `runtime_id` on each agent. A setup that names no runtime and gives every model a thinking level builds and syncs as before. **Breaking:** `RenderedAgent.model.thinking` is now optional, so a connector that reads it has to handle a model without one.
- 0e541b1: Add `squads` to a target, so one target can describe several squads, each with its own `name`, `leader`, `members` and instructions from `squads/<id>.md`. A member is an agent id, or `{ id, role }` to give it a role in that squad, and an agent in no squad is in none. `build` writes `squads/<id>.md` for each squad, and the Multica connector's `plan` and `sync` match each squad by name and sync its instructions, members, roles and leader. `RenderedSetup` gets `squads`, with an `id` on each `RenderedSquad`, and `MulticaLive` gets `squads`. The single `squad` key keeps working and builds and syncs as before, and `RenderedSetup.squad` and `MulticaLive.squad` stay, deprecated, for connectors that read them.

### Patch Changes

- 6313ed4: Link the docs and the 10xAgents guide from the README, and point the package's `homepage` at the docs. The package also gets the `software-factory` keyword.
- d8bde4a: Both packages now include the MIT licence text in a `LICENSE` file.

## 0.7.0

### Minor Changes

- 57d4d73: `bench` no longer prices a model it has no price for at Opus 5.5's rates: a run or Claude Code session with any of that usage now reads `n/a`, and the totals count only the costs that are known. The new `runs-cost-unknown` and `sessions-cost-unknown` metrics count, by seat, what each total leaves out. A note names each model with its runs or sessions, seats and tokens by kind, and with `--format json` the same numbers are in each source's `unpriced` rows. Fable 5.2 now has its own prices: $8 input, $40 output, $0.20 cache read and $10 cache write per million tokens.

  **Breaking:** `usage.cost` and `subagents.usage.cost` in the Claude Code session rows, and the `SessionRow` type, can now be `null`, so a script that sums them should skip `null`.

- 1610de9: A target can now set an agent's model: list it as `{ id, model: { id, thinking } }`, or as `{ id, traits, model }` with opt-in traits too, and that model replaces the agent's own in this target only, in the rendered agent, in `{{agent.model.id}}` and `{{agent.model.thinking}}`, and in what a connector syncs. An object entry needs `traits`, `model` or both, and `validate` now says so with `must be an agent id, or { id } with traits, model or both`. `TargetAgent` keeps `traits` as an array on the object form and adds an optional `model`.

## 0.6.0

### Minor Changes

- 2a68f4c: Let a target give an agent opt-in traits for that target only, by listing it as `{ id, traits }` in `agents`, like `{ id: qa, traits: [merge-on-pass] }`. The traits render after the agent's own, with the same params and overrides, and `validate` reports an unknown trait, a missing param or a trait the agent already has against `target.yaml`. The new `TargetAgent` type names an entry.

  **Breaking:** entries of `Target["agents"]` and `RenderedTarget["agents"]` are now `string | { id, traits }`, so library code that reads them as strings takes the `id` of an object entry. A `target.yaml` that lists plain ids needs no change.

## 0.5.0

### Minor Changes

- f7003cb: `plan` and `sync` now go through every target of the setup when `--target` is left out: the targets in the setup's own `targets/` folder, in slug order, without the ones from the setups it extends. Each target starts with a `Target <slug> (1 of 2)` line, and a target that's up to date, skipped or failed no longer stops the ones after it. `--workspace` now needs `--target` when the setup has two or more targets. `validateSetup` with a `target` now checks only that target's own templates, beside the setup's. **Breaking:** a setup whose config sets `target` now gets all its own targets from `plan` and `sync`, so pass `--target` to sync one.

## 0.4.0

### Minor Changes

- 797226e: Reach private GitHub sources with the gh CLI's token. When `GITHUB_TOKEN` and `GH_TOKEN` aren't set, or GitHub rejects the one that is as invalid or expired, `install`, `validate`, `build` and the other commands that fetch a GitHub source retry once with the token from `gh auth token`. gh runs only after GitHub refuses a request, so public sources and cached ones never start it. `GH_TOKEN` now counts too, after `GITHUB_TOKEN`.

## 0.3.0

### Minor Changes

- 53711e6: A workflow can set a `prefix`, the text a connector that merges workflows puts before a later workflow's column names in place of its id. With `prefix: In Parts /`, the Multica connector names a later workflow's `planning` column In Parts / Planning, where it would otherwise be Part Planning. A `prefix` can't be empty or start or end with a space. To rename a live workspace's columns, rename each status with `multica issue-status update` before you sync, so it keeps its key and its issues.

### Patch Changes

- e8e3e77: `10xagents init --dir my-setup` now writes the new setup into `my-setup/`, as `--help` says. Before, a plain name that wasn't an existing folder was read as a bundled setup's name, and `init` stopped with an error unless you wrote `--dir ./my-setup`. A `github:` source for `--dir` still stops with an error, now before anything is fetched.
- e8e3e77: The CLI now asks its questions on standard error, so standard output carries only the command's output. Before, when several Multica profiles were logged in, `10xagents bench --format json > bench.json` wrote the profile question into the JSON file, and you never saw it. The numbered list of profiles is now part of the question, so it goes to standard error with it.

## 0.2.0

### Minor Changes

- 560c8a0: `10xagents` now bundles `starter`, a lead, a builder and a reviewer on one `request` workflow, in place of Ultracode, and `init` extends `starter` by default. The `@10xagents/connector-multica` README's examples use the starter.

  **Breaking:** the bundled setup `ultracode` is gone, so `extends: ["ultracode"]` and `--from ultracode` fail. Extend `starter`, or a setup of your own.

## 0.1.0

### Minor Changes

- 5ead209: Add `10xagents bench`, which measures how a setup works on its platform over a window, and shows every metric it can't measure as `n/a`, never as 0. It reports the metrics of a shared catalogue (`METRICS`), in four groups: outcome, review, cost and time, and context. The Multica connector measures requests, from their first run to Done, the time each seat's runs wait and run, what they cost, why they fail, QA's review cycles and the old setup's verdicts. The Claude Code collector (`claudeCodeCollector`) reads the transcripts in `$CLAUDE_CONFIG_DIR/projects`, or `~/.claude/projects`, for the context at a run's start, compactions, subagents, skill loads and the tool output that fills the context. `bench` takes `--since` and `--until`, as days back or a local date and time, `--cutover`, which splits requests into `before`, `across` and `after`, `--compare <hashA> <hashB>`, `--review-step` and `--plan-step` (both repeatable), `--profile` and `--format json`, whose rows hold counts, times and costs, never titles or comment text. It reads only the target's `id`, `workspace` and `connector`, so a setup with one `target.yaml` is enough.

  `sync` now appends `{ target, setupHash, sources, time }` to `sync-log.jsonl` after it applies changes, so `bench --compare` can tell which setup was live when each run started. The `Connector` contract changes with it: `bench` takes a `BenchQuery` with the window, a `BenchSplit` and the review and plan steps, and returns a `BenchResult` with rows and notes beside the metrics, a connector can name its agents' Claude Code folders with `runFolders`, and the library exports `runCli` to run the command line from code.

- 8dadd15: Add `10xagents validate` and `10xagents build`. `validate` checks a setup's agents, templates, traits, workflows and targets, and prints each error as `<file>: <field>: <message>`. `build --target <slug>` renders each agent's prompt, each workflow's steps, the shared context and the squad into `dist/`, and gives the same bytes for the same setup. `connectors` lists the installed connectors and what each one can do. `init`, `install`, `plan`, `sync` and `bench` are listed, and exit 1 until a later release adds them.

  The package also exports the `Connector` contract, the loader and the renderer. `@10xagents/connector-multica` now exports its connector with Multica's capabilities, so `build` renders for Multica: its sync comes in a later release.

- 579a717: Add `10xagents plan` and `10xagents sync`, and the Multica connector's sync. `plan` reads the target's workspace and lists what differs: each agent's instructions and settings, the skills under `skills/` and `targets/<slug>/skills/`, the squad, the Default workflow and the Agent context. `sync` applies only what differs, after you confirm or with `--yes`, then checks again and exits 1 on anything left. Both take `--profile`, `--workspace` and `--diff`, and `sync` takes `--dry-run`. A `!` line names what only a person can set up, like a missing agent or a disabled skill, and makes the command exit 1. A target's workflows merge into one Multica workflow: the first keeps its column names, and every later one's custom columns are prefixed with the workflow's name, like `Part Planning`. The connector also checks what Multica would refuse before it reads anything: a step over 8000 characters, a description over 255, fixed columns out of place, a skill whose `SKILL.md` names another skill, a squad with no instructions, and two workflows that disagree about a shared column.

  The `Connector` contract grows to match: `pull` takes `PullOptions`, `apply` can return the changes that failed, a `Change` can be a `note` and carry the connector's own `data`, and a connector can declare `validate`, and `place`, which names where `pull` read so `sync` confirms that workspace and re-checks it through the same profile. `RenderedSetup` now lists the target's `skills`.

- 1bafe37: Ultracode now runs on two workflows: `request` for an issue with no parent, and `part` for a sub-issue. `part` has its own Planning, Plan Review, Plan Approval, In Parts and Quality Assurance steps, and shares the built-in columns with `request`. On Multica, its columns become `Part Planning`, `Part Plan Review` and so on. A new global trait tells every agent which column a sub-issue moves to, and the Dispatcher's `select-workflow` trait names the column each workflow starts at. The `request` steps and the other global traits don't change.

  **Breaking:** the Agent context and the Dispatcher now name the `part` workflow's columns, so a target that extends Ultracode must list `workflows: [request, part]`. A target that lists only `request` fails `validate`.

- dfa7e8f: Start `10xagents` and `@10xagents/connector-multica`. The `10xagents` command prints its help and version, and the package bundles the setups from the repository's `setups/` folder. The connector exports only its `platform` name for now.
- 9190f56: Add setup sources and layering. A setup's `10xagents.config.ts` can now `extend` other setups: a local path, a bundled setup's name, or `github:<owner>/<repo>[/<subdir>][#<ref>]` (`gh:` for short). Every template, trait, agent, workflow, step, target and skill resolves by id, the setup's own first and then the extended setups, the last listed first, and an item with the same id replaces the extended one whole. A workflow folder with only `steps/` changes those steps of an extended workflow.

  `10xagents install` pins each GitHub source to a commit and a content hash in `10xagents.lock`, and `install --update` moves each to its ref's latest commit. `validate` and `build` use the locked commit, and fail with a hint to run `install` when a source isn't locked. Fetched sources are cached by commit under `~/.cache/10xagents`, and `GITHUB_TOKEN` reaches private repositories. `10xagents init [--from <source>]` writes a config with no import, so it loads where `10xagents` isn't installed, plus a starter target and the lock. `--dir` now takes any source, and prints the commit a GitHub ref resolves to.

- b98d332: Add Ultracode, the bundled setup that `10xagents init` extends by default. It's a squad of seven agents (Dispatcher, Planner, Designer, Builder, QA, Writer and Ops) that takes a request from triage through planning, building and review on one workflow, `request`. The agents' own text sits in each agent's `sections`, the rules every run needs are global traits, and each column with an agent has its step. The `example` target lists every agent, sets `vars.owner`, and carries a skeleton `workspace` skill to fill in with your repositories and conventions. A setup that extends `ultracode` changes a step or a global trait with an override.

### Patch Changes

- da37eec: Add a README to each package. The `10xagents` README covers every command and its flags, including the `--review-step` and `--plan-step` a setup with Ultracode's `part` workflow passes to `bench`, and Ultracode gets a README of its own: its seats, how the work moves on the `request` and `part` workflows, what keeps it cheap and how to measure it. The `@10xagents/connector-multica` README covers what it syncs, how it merges a target's workflows into Multica's Default workflow, what it leaves to you and how it benchmarks.
