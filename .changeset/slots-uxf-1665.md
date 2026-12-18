---
"10xagents": major
"@10xagents/connector-multica": patch
---

Replace an agent's `sections` and `traits` with `slots`, where each slot is one string or a list of fragments rendered in order. In a list, a string is always text and `{ id: <trait-id>, params }` is always a reference to an opt-in trait, so a trait can now come before the agent's own text and lands in the slot it's listed in. A target's `agents[].traits` is unchanged, and its traits still go to their `section:` slot after the agent's own fragments. `validate` reports a bad fragment at its index, like `slots.boundaries[1]`, the exported `Agent` type has `slots`, and the new `SlotFragment` type describes one fragment. **Breaking:** move each `sections.<id>` text to `slots.<id>`, and add each agent trait as `{ id: <trait-id> }` to the list of the slot its `section:` names:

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
