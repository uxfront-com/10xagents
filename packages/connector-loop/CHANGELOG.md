# @10xagents/connector-loop

## 1.1.0

### Minor Changes

- 27302b4: Add the n8n Loop connector. Install it beside `10xagents`, sign in with `loop login` and set `connector: loop` in a target: `10xagents plan` and `10xagents sync` then create each agent as a Loop bot with its name and prompt, and keep the prompt in line. Every feature Loop can't hold, like skills, squads, workflows and models, prints as a `·` note. The package exports `connector`, as its default export too, `createConnector`, `validate` and `platform`.

### Patch Changes

- Updated dependencies [830f1cb]
  - 10xagents@1.0.0
