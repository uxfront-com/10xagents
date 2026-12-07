---
"10xagents": minor
---

A target can now set an agent's model: list it as `{ id, model: { id, thinking } }`, or as `{ id, traits, model }` with opt-in traits too, and that model replaces the agent's own in this target only, in the rendered agent, in `{{agent.model.id}}` and `{{agent.model.thinking}}`, and in what a connector syncs. An object entry needs `traits`, `model` or both, and `validate` now says so with `must be an agent id, or { id } with traits, model or both`. `TargetAgent` keeps `traits` as an array on the object form and adds an optional `model`.
