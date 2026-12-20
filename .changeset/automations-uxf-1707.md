---
"10xagents": minor
"@10xagents/connector-multica": minor
---

Add automations: a prompt that an agent or a squad runs on a schedule. A setup declares each one in `automations/<id>.md`, with its title, assignee, mode, optional issue title and schedules as frontmatter, and a target lists the ones it runs under `automations`, as an id or as `{ id, schedules }` to change the schedule there. `validate` checks every field, `build` writes `automations/<id>.md`, and `RenderedSetup` gains `automations`, with the new `RenderedAutomation` type. Connectors declare it with the optional `automations` capability, which `connectors` now prints, and a target that lists automations fails on a connector without it. The Multica connector has it: `plan` and `sync` now create, update and delete autopilots with their schedule triggers, deleting only the ones they marked as this target's, and leave webhook triggers, paused autopilots and disabled triggers as they are.
