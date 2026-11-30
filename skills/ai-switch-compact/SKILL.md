---
name: ai-switch-compact
description: "Keep AI-Switch project memory small and current. Use when PROGRESS.md or .ai-switch/STATE.md grows beyond its token budget, many tasks are finished, decisions were superseded, or handoff loading feels slow or noisy; also on ai-switch compact. Archives completed tasks and superseded decisions with an index, removes duplicates, and preserves every active user requirement and unresolved issue."
license: MIT
compatibility: "Optional helper script needs Node.js 18+ and git. Everything also works manually with git and Markdown."
metadata:
  version: "2.0.0"
---

# ai-switch-compact — bounded active context

Helper `ais` = `node ../ai-switch/scripts/ai-switch.mjs`; see [protocol](../ai-switch/references/protocol.md). Compaction **moves** information to `.ai-switch/archive/`; it never silently deletes.

## Steps
1. `ais budget` — see which layer is over (L0 ≈ 700, L1 ≈ 2000 tokens; estimates are approximate).
2. `ais compact` (dry run). Review, then `ais compact --apply`. The script archives **verified/cancelled tasks**, **superseded decisions**, and **duplicate older verification records**, and appends to `archive/INDEX.md`. It never touches CONSTRAINTS.md.
3. Then do the judgment part yourself (the script lists "todo (agent)" items):
   - STATE.md: fold repetitive progress lines into one; move completed items to `archive/state-<date>.md` (copy the original text there first, then shorten STATE.md), leaving a pointer; keep active acceptance criteria, known issues, relevant files, next action.
   - PROGRESS.md: keep it a 300–700 token entry point; no duplicated overview.
   - Re-derivable facts (what code does, file lists) can be dropped from memory; **keep** what cannot be cheaply recovered: user requirements, rejected alternatives, why-decisions, failed approaches, external/manual state.
   - Use the original evidence (archived task/decision text) when condensing; do not summarize a summary of a summary.
   - Write with `ais write … --expect-hash`, then `ais stamp`, `ais validate`, `ais budget`.
4. Report: tokens before/after (approximate), what was archived and where, what was kept and why. If still over budget because active constraints are large, say so — never drop active requirements to meet a budget.

## Rules
- Active user constraints, unresolved blockers, and decisions that still bind work stay in the active files.
- Archive first, then remove from the active file (crash-safe: duplicates, not loss).
- Load archives later only through `archive/INDEX.md` when the task needs them.
