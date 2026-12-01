---
"10xagents": minor
"@10xagents/connector-multica": minor
---

`bench` no longer prices a model it has no price for at Opus 5.5's rates. That usage now gets no cost, so a run or Claude Code session with any of it reads `n/a`, and the totals count only the costs that are known. The new `runs-cost-unknown` and `sessions-cost-unknown` metrics count, by seat, what each total leaves out, and a note names each model with its runs or sessions, seats and tokens by kind. With `--format json`, the same numbers are in each source's `unpriced` rows. Fable 5.2 now has its own prices: $8 input, $40 output, $0.20 cache read and $10 cache write per million tokens.

**Breaking:** `usage.cost` and `subagents.usage.cost` in the Claude Code session rows, and the `SessionRow` type, can now be `null`, so a script that sums them should skip `null`.
