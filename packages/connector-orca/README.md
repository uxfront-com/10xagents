# @10xagents/connector-orca

The Orca connector lets `10xagents` keep the bots of an [Orca](https://orca.dev) app in line with your setup. Each agent of a target goes to the Orca bot with the same name, and the agent's rendered prompt becomes the bot's `SOUL.md`. It changes only what differs, never creates or deletes a bot, and prints every feature Orca can't hold as a `·` note.

## Install

Install it beside the CLI, since `10xagents` loads the connector a target names as `connector: orca` from this package:

```bash
npm install --save-dev 10xagents @10xagents/connector-orca
```

The connector works on the computer Orca runs on. It reads and writes the bot homes in Orca's bots folder, so it needs no sign-in and no running app.

## Usage

Create one bot in Orca's sidebar for each agent of the target, with the agent's name. Orca creates bots only from its own window, so the connector can't make them for you.

Then point a target at the connector:

```yaml
id: my-team
connector: orca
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

Each command reads the bots folder that `--profile` names, else `~/.orca/bots`, where Orca keeps its bots. A bot's home is a folder in it, with the bot's id and name in `bot.json`, who it is in `SOUL.md` and what it remembers in `MEMORY.md`. With no bots folder, `plan` stops with `No Orca bots folder at <folder>`.

## What it syncs

`plan` matches each agent to a bot by its name, trimmed and in any case:

- With one bot whose `SOUL.md` differs from the prompt, `sync` replaces `SOUL.md` with the prompt. Orca reads it when a chat starts, so the bot's next chat runs on the new prompt. The bot keeps everything else, like its memory, skills, agent, model and connected apps.
- With no bot of that name, `plan` prints a `!` line and exits 1. Create the bot in Orca's sidebar, then sync again. `sync` still makes the other changes.
- With two or more bots of that name, `plan` prints a `!` line and exits 1. Rename or delete all but one in Orca.
- Bots the target doesn't name are left alone.

`SOUL.md` holds the prompt and nothing else. An edit made in Orca, by you or by the bot, shows as a difference in the next `plan`, and `sync` replaces it. Put what the bot should keep in its memory, or in the setup. When `SOUL.md` changes between `plan` and `sync`, `sync` leaves it as it is and asks you to plan again.

| 10xagents feature           | In Orca       | Why                                                                                                         |
| --------------------------- | ------------- | ----------------------------------------------------------------------------------------------------------- |
| Agent name                  | not supported | A bot is created and named in Orca's window. The connector matches bots by name, up to 64 characters        |
| Prompt                      | synced        | The bot's `SOUL.md`                                                                                         |
| Global traits               | synced        | Orca has no context every bot reads, so they go into each bot's `SOUL.md`                                   |
| Model                       | not supported | A bot's agent and model are set in Orca's window, and stored where the connector doesn't write              |
| Description                 | not supported | Orca shows the first paragraph of `SOUL.md` as the bot's description, so it comes from the prompt           |
| Concurrency                 | not supported | A bot has no concurrency setting                                                                            |
| Runtime                     | not supported | A bot runs on the computer Orca runs on, so there are no runtimes to pick from                              |
| Skills                      | not supported | Not yet: the connector writes only `SOUL.md`, and a bot's own skills are a folder in its home               |
| Squads                      | not supported | Orca's bot groups are created in its window, and stored where the connector doesn't write                   |
| Workflows                   | not supported | Orca moves work through a coordinator bot and its tasks, which Orca marks experimental, not through columns |
| Workspace, or `--workspace` | not supported | A bots folder holds one set of bots, so every target syncs into the folder the connector reads              |
| `bench`                     | not supported | The connector reports no metrics                                                                            |

`validate` reports an agent whose name is empty or over 64 characters, since Orca would refuse the bot. It also reports two agents of a target whose names differ only in case, since the connector would match both to one bot.

## Capabilities

| Capability         | Value | Why                                            |
| ------------------ | ----- | ---------------------------------------------- |
| `sharedContext`    | no    | The global traits go into each bot's `SOUL.md` |
| `workflowPerIssue` | no    | Orca has no workflows a connector can write    |
| `squads`           | no    | Orca has no squads a connector can write       |
| `skills`           | no    | The connector doesn't sync skills yet          |
| `metrics`          | none  | The connector has no `bench`                   |
