# @10xagents/connector-loop

The n8n Loop connector lets `10xagents` keep the bots of an n8n Loop account in line with your setup. Each agent of a target becomes a Loop bot, with the agent's name as the bot's name and its rendered prompt as the bot's job. It changes only what differs, never deletes a bot, and prints every feature Loop can't hold as a `·` note.

## Install

Install it beside the CLI, since `10xagents` loads the connector a target names as `connector: loop` from this package:

```bash
npm install --save-dev 10xagents @10xagents/connector-loop
```

Then sign in to your Loop account with Loop's own CLI:

```bash
loop login
```

The connector reads the session `loop login` saves in Loop's data folder, and calls your account's server with it. It needs that session: a Loop that isn't signed in to an account can't be synced.

## Usage

Point a target at the connector:

```yaml
id: my-team
connector: loop
workflows: [request]
agents: [lead, builder, reviewer]
vars:
  owner: Sam Lee
```

Then compare and sync:

```bash
npx 10xagents plan --diff
npx 10xagents sync
```

Each command reads the data folder that `--profile` names, else `$LOOP_DATA_DIR`, else the desktop app's folder, where `loop` looks too:

| System  | Data folder                                               |
| ------- | --------------------------------------------------------- |
| macOS   | `~/Library/Application Support/n8n Loop`                  |
| Windows | `%APPDATA%\n8n Loop`                                      |
| Linux   | `$XDG_DATA_HOME/n8n-loop`, else `~/.local/share/n8n-loop` |

The connector uses the app's own session once the app has synced it, else the one `loop login` saved. With neither, `plan` stops with `Not signed in to n8n Loop in <folder>: run loop login`.

## What it syncs

`plan` matches each agent to a bot by its name, trimmed:

- With no bot of that name, `sync` creates one, with the agent's name and prompt. A new bot has no connected apps or routines, and asks before it changes anything. You widen it in Loop.
- With one bot whose job differs from the prompt, `sync` changes the job. The bot keeps everything else, like its apps, rules, folders, routines, model and face.
- With two or more bots of that name, `plan` prints a `!` line and exits 1. Rename or delete all but one in Loop.
- Bots the target doesn't name are left alone.

A renamed agent gets a new bot, and the old one stays until you delete it in Loop.

| 10xagents feature           | In Loop       | Why                                                                                        |
| --------------------------- | ------------- | ------------------------------------------------------------------------------------------ |
| Agent name                  | synced        | The bot's name, up to 60 characters                                                        |
| Prompt                      | synced        | The bot's job, up to 20,000 characters                                                     |
| Global traits               | synced        | Loop has no context every bot reads, so they go into each bot's job                        |
| Model                       | not supported | Loop names models by its own ids, so each bot keeps the model Loop gives it                |
| Description                 | not supported | A bot has no description                                                                   |
| Concurrency                 | not supported | A bot has no concurrency setting                                                           |
| Runtime                     | not supported | Loop has no runtimes to pick from                                                          |
| Skills                      | not supported | A bot has no skills                                                                        |
| Squads                      | not supported | Loop has no squads: bots hand work to each other by name                                   |
| Workflows                   | not supported | Loop's project boards are a different model from 10xagents columns                         |
| Workspace, or `--workspace` | not supported | An account has one set of bots, so every target syncs into the account you're signed in to |
| `bench`                     | not supported | The connector reports no metrics                                                           |

`validate` reports an agent whose name is empty or over 60 characters, or whose prompt is over 20,000, since Loop would refuse the bot. It also reports two agents of a target with the same name, since `sync` would make two bots that the connector can't tell apart.

## Capabilities

| Capability         | Value | Why                                      |
| ------------------ | ----- | ---------------------------------------- |
| `sharedContext`    | no    | The global traits go into each bot's job |
| `workflowPerIssue` | no    | Loop has no workflows a client can write |
| `squads`           | no    | Loop has no squads                       |
| `skills`           | no    | A bot has no skills                      |
| `metrics`          | none  | The connector has no `bench`             |

## Loop's API

The connector calls Loop's host API at version 2, the version Loop serves today. When Loop stops serving it, `plan` stops with a message to update `@10xagents/connector-loop`.
