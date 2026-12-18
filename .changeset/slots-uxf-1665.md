---
"10xagents": major
"@10xagents/connector-multica": patch
---

Replace an agent's `sections` and `traits` with `slots`, where each slot is one string or a list of fragments rendered in order. In a list, a string is always text and `{ trait: <id>, params }` is a reference to an opt-in trait, so a trait can now come before the agent's own text and lands in the slot it's listed in. A target's `agents[].traits` still takes bare trait ids, and its object form is now `{ trait, params }`, the same as in a slot. `validate` reports a bad fragment at its index, like `slots.boundaries[1]`, and the exported `TraitRef` type is now `{ trait, params }`, with a new `SlotFragment` type. **Breaking:** move each `sections.<id>` text to `slots.<id>`, add each agent trait as `{ trait: <id> }` to the slot its `section:` names, and rename `{ id, params }` to `{ trait, params }` in a target's `agents[].traits`:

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
    - { trait: plan-from-code }
    - { trait: tone, params: { formal: false } }
  handback: A plan.
```
