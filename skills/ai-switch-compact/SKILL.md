---
name: ai-switch-compact
description: "Keep AI-Switch project memory small and current. Use when PROGRESS.md or .ai-switch/STATE.md grows beyond its token budget, many tasks are finished, decisions were superseded, or handoff loading feels slow or noisy; also on ai-switch compact. Archives completed tasks and superseded decisions with an index, removes duplicates, and preserves every active user requirement and unresolved issue."
license: MIT
compatibility: "Optional helper script needs Node.js 18+ and git. Everything also works manually with git and Markdown."
metadata:
  version: "2.1.0"
---
# ai-switch-compact — bounded active context

`ais` = `node ../ai-switch/scripts/ai-switch.mjs`; rules: [protocol](../ai-switch/references/protocol.md). Compaction **moves** information to `.ai-switch/archive/`; it never silently deletes.

## Steps
1. `ais budget` — which layer is over (L0 ≈ 700, L1 ≈ 2000 tokens; estimates are approximate). `ais context` shows what a new agent would actually load.
2. `ais compact` (dry run), review, then `ais compact --apply`. It archives **verified/cancelled tasks**, **superseded decisions**, and **duplicate older verification records**, and appends to `archive/INDEX.md`. It never touches CONSTRAINTS.md.
3. Then the judgment part (the script lists "todo (agent)" items):
   - STATE.md: fold repetitive progress lines; copy completed items to `archive/state-<date>.md` first, then shorten STATE.md, leaving a pointer. Keep active acceptance criteria, known issues, relevant files, next action.
   - PROGRESS.md: a 300–700 token entry point, no duplicated overview.
   - Drop what is cheap to re-derive (what code does, file lists); **keep** what is not: user requirements, rejected alternatives, why-decisions, failed approaches, external/manual state.
   - Condense from the original archived text, not from a summary of a summary.
   - Write with `ais read` + `ais write --expect-hash`, then `ais stamp`, `ais validate`, `ais budget`.
4. Report: tokens before/after (approximate), what moved where, what stayed and why. If still over budget because active constraints are large, say so — never drop active requirements to meet a budget. Old local logs/snapshots: `ais gc` (dry run first).

## Rules
- Active user constraints, unresolved blockers, and still-binding decisions stay active.
- Archive first, then remove (a crash duplicates, never loses). Load archives only via `archive/INDEX.md`.
- **Errors:** read the `class:` line (or `--json` `error.class`), not just the exit code. `recoverable`/`reconcile` → apply the `try:` hints and retry (≤ 2 times, no user prompt needed); `critical` → stop and tell the user; do not work around it. Details: [protocol](../ai-switch/references/protocol.md).
- Compaction is optional: if `compact --apply` fails, memory is unchanged (archive-first); report it and continue — never block a checkpoint on it.
