---
"10xagents": minor
---

Let a target give an agent opt-in traits for that target only, by listing it as `{ id, traits }` in `agents`, like `{ id: qa, traits: [merge-on-pass] }`. The traits render after the agent's own, with the same params and overrides, and `validate` reports an unknown trait, a missing param or a trait the agent already has against `target.yaml`. The new `TargetAgent` type names an entry.

**Breaking:** entries of `Target["agents"]` and `RenderedTarget["agents"]` are now `string | { id, traits }`, so library code that reads them as strings takes the `id` of an object entry. A `target.yaml` that lists plain ids needs no change.
