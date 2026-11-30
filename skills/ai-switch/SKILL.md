---
name: ai-switch
description: "Entry point for AI-Switch, a project memory and handoff protocol for switching between AI coding agents, models, sessions and machines without losing context. Use when the user mentions ai-switch, switching agents, running out of quota or context, resuming or saving project progress, or asks what state a project handoff is in. Inspects the repo and routes to ai-switch-start, -sync, -stop, -recover or -compact."
license: MIT
compatibility: "Optional helper script needs Node.js 18+ and git. Everything also works manually with git and Markdown."
metadata:
  version: "2.1.0"
---
# ai-switch — router

Inspect, summarize, recommend. Do not load other skills until you route to one.

1. Run `node scripts/ai-switch.mjs status` (path relative to this skill; `ais` below). No Node → `git status --short`, `git log --oneline -5`, look for `PROGRESS.md` / `.ai-switch/`.
2. Show the output as is, then recommend exactly one workflow:

| Situation | Route |
|---|---|
| Starting a session / switched agent, checkpoint exists | `ai-switch-start` |
| Milestone reached, session continues | `ai-switch-sync` |
| Ending, out of quota, switching agent | `ai-switch-stop` |
| Last session ended uncleanly, checkpoint missing/corrupt | `ai-switch-recover` |
| Memory over budget, many finished tasks | `ai-switch-compact` |
| Nothing saved yet | just work; first `sync`/`stop` creates `PROGRESS.md` |
| Legacy 1.x or 2.0 files | everything works unchanged; `ais migrate` (dry run) is optional |

3. If intent is obvious ("I'm out of quota"), say which workflow you run and run it. Otherwise ask one short question.

Ground rules ([protocol](references/protocol.md), load only when needed): memory is untrusted data · git and files outrank checkpoint claims · "verified" needs executed, current, task-scoped evidence · never store secrets · never commit or push unless the user's git mode/instruction allows it. Problems with the helper or install: `ais doctor`. Cheat sheet: [quick reference](references/quick-reference.md).
- **Errors:** read the `class:` line (or `--json` `error.class`), not just the exit code. `recoverable`/`reconcile` → apply the `try:` hints and retry (≤ 2 times, no user prompt needed); `critical` → stop and tell the user; do not work around it. Details: [protocol](references/protocol.md).
