---
name: ai-switch-sync
description: "Create a lightweight AI-Switch checkpoint without ending the session. Use after a milestone such as finishing a feature or migration, fixing a major bug, passing a significant build or test, changing an architectural decision, before risky refactoring, before context compaction, or before anything that could interrupt the session. Also use when the user says ai-switch sync or checkpoint."
license: MIT
compatibility: "Optional helper script needs Node.js 18+ and git. Everything also works manually with git and Markdown."
metadata:
  version: "2.0.0"
---

# ai-switch-sync — quick checkpoint, session continues

Same formats and rules as stop, but minimal and **never ends the session**. Helper `ais` = `node ../ai-switch/scripts/ai-switch.mjs`; see [protocol](../ai-switch/references/protocol.md).

## When to run (suggest it yourself at these moments)
Feature done · migration done · major bug fixed · significant build/test passed or failed · architecture decision changed · new user constraint learned · before a risky refactor · before your context is compacted · before a long or possibly-interrupting command. No hooks are assumed; you cannot see remaining quota, so prefer syncing early.

## Steps (aim for < 1 minute, < 500 tokens of writing)
1. `ais status` (init with `ais init` if there is no `PROGRESS.md`).
2. Edit only what changed, via `ais write <path> --expect-hash $(ais hash <path>) < content`:
   - current task + status words; the one next action;
   - new user requirement → C-n (`source: user`, quote it);
   - new/changed decision → D-n (mark the old one `status: superseded`, never delete);
   - a failed approach worth not repeating (one line).
3. New evidence only: `ais verify run --kind <build|test|lint|typecheck> -- <cmd>`; do not re-run everything.
4. `ais stamp` (without `--ended`: the session is still open, so a crash later is detectable).
5. Do **not** commit by default (git mode `manual`). Only if the user enabled a mode and this is a real milestone: `ais commit …` per the stop skill. Avoid noise commits.
6. One-line confirmation: "Synced: <task> [<status>], next: <step>".

## Rules
- Never mark `verified` without a record; never write secrets; never convert your assumptions into constraints.
- Do not rewrite the whole memory each time; do not summarize earlier summaries — compaction is `ai-switch-compact`.
