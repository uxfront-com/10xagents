# @10xagents/connector-orca

## 0.1.0

### Minor Changes

- 1353924: Add `@10xagents/connector-orca`, the connector for Orca. A target with `connector: orca` now runs `plan` and `sync` against the bots in Orca's bots folder, `~/.orca/bots` or the folder `--profile` names: each agent's rendered prompt becomes the `SOUL.md` of the Orca bot with the same name. Orca creates bots only in its own window, so `plan` asks you to create a missing bot there, and every feature Orca can't hold, like skills, squads, workflows and models, prints as a note. The package exports `connector`, `createConnector`, `validate`, `platform` and the `LiveBot` and `OrcaLive` types.
