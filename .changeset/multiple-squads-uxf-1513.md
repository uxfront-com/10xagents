---
"10xagents": minor
"@10xagents/connector-multica": minor
---

Add `squads` to a target, so one target can describe several squads, each with its own `name`, `leader`, `members` and instructions from `squads/<id>.md`. A member is an agent id, or `{ id, role }` to give it a role in that squad, and an agent in no squad is in none. `build` writes `squads/<id>.md` for each squad, and the Multica connector's `plan` and `sync` match each squad by name and sync its instructions, members, roles and leader. `RenderedSetup` gets `squads`, with an `id` on each `RenderedSquad`, and `MulticaLive` gets `squads`. The single `squad` key keeps working and builds and syncs as before, and `RenderedSetup.squad` and `MulticaLive.squad` stay, deprecated, for connectors that read them.
