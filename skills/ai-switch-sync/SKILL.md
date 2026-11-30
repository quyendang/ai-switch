---
name: ai-switch-sync
description: "Create a lightweight AI-Switch checkpoint without ending the session. Use after a milestone such as finishing a feature or migration, fixing a major bug, passing a significant build or test, changing an architectural decision, before risky refactoring, before context compaction, or before anything that could interrupt the session. Also use when the user says ai-switch sync or checkpoint."
license: MIT
compatibility: "Optional helper script needs Node.js 18+ and git. Everything also works manually with git and Markdown."
metadata:
  version: "2.1.0"
---
# ai-switch-sync — quick checkpoint, session continues

Minimal, **never ends the session**. `ais` = `node ../ai-switch/scripts/ai-switch.mjs`; rules: [protocol](../ai-switch/references/protocol.md).

## When (suggest it yourself)
Feature or migration done · major bug fixed · significant build/test passed or failed · decision changed · new user constraint · before a risky refactor · before your context is compacted · before a long command. You cannot see remaining quota, so sync early. Optional hooks (`ais hooks print claude`) only remind; they never save.

## Steps (< 1 minute, < 500 tokens of writing)
1. `ais status` (`ais init` if there is no `PROGRESS.md`).
2. Change only what changed: `ais read <path>` → edit → `ais write <path> --expect-hash <hash> < content` (exit 5 = re-read, merge, write again, ≤ 2 times):
   - current task + status words, the one next action;
   - new user requirement → C-n (`source: user`, quote it);
   - new/changed decision → D-n (old one `status: superseded`, never deleted);
   - a failed approach worth not repeating (one line).
3. New evidence only: `ais verify run --kind <build|test|lint|typecheck> [--task TASK-n] -- <cmd>`.
4. `ais stamp --agent <name>` (no `--ended`: the session is still open, so a later crash is detectable).
5. No commit by default (git mode `manual`). Only when the user enabled a mode and this is a real milestone: `ais commit …`. Avoid noise commits.
6. One line: "Synced: <task> [<status>], next: <step>".

## Rules
- No `verified` without executed, current evidence · no secrets · never turn assumptions into constraints.
- Don't rewrite everything each time or summarize summaries; compaction is `ai-switch-compact`.
- **Errors:** read the `class:` line (or `--json` `error.class`), not just the exit code. `recoverable`/`reconcile` → apply the `try:` hints and retry (≤ 2 times, no user prompt needed); `critical` → stop and tell the user; do not work around it. Details: [protocol](../ai-switch/references/protocol.md).
