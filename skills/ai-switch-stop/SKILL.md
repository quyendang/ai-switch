---
name: ai-switch-stop
description: "Safely save the current development session so another AI agent, model, or machine can continue. Use when the user is ending a session, ran out of quota or context, wants to switch agents, or says ai-switch stop, save progress, checkpoint, or hand off. Records task state, requirements, decisions, changed files, failures, blockers, verification evidence and the exact next step, writes atomically, and commits only if the user's git mode allows it."
license: MIT
compatibility: "Optional helper script needs Node.js 18+ and git. Everything also works manually with git and Markdown."
metadata:
  version: "2.0.0"
---

# ai-switch-stop — save and hand off

Helper `ais` = `node ../ai-switch/scripts/ai-switch.mjs`; formats and rules: [protocol](../ai-switch/references/protocol.md).

## Steps

1. **Gather facts, not memories.** `ais status`, `git status --short`, `git diff --stat`. List changed files from git, not from recollection. Mark files you did not touch as "user/other changes".
2. **Initialize if needed.** No `PROGRESS.md` → `ais init` (Lite). Use `--mode advanced` only if the project already has `.ai-switch/` or the user asks.
3. **Update memory** by reading the current file, merging, and writing the whole file with `ais write <path> --expect-hash $(ais hash <path>) < new-content` (atomic; `exit 5` = someone else changed it → re-read and merge).
   - **PROGRESS.md (L0, ≤ ~700 tokens):** overview, current task, status, blockers, next action, pointers, short Constraints/Decisions lists in Lite mode.
   - **Advanced:** STATE.md (objective, active task + acceptance criteria, done, remaining, relevant files/symbols, known issues, required verification, next action); CONSTRAINTS.md; DECISIONS.md; task files.
   - Record: current task; completed vs incomplete (protocol status words); **new user requirements** as C-n quoting the user (`source: user`); technical decisions D-n with rationale and rejected alternatives (`source: agent` unless the user decided); **failed attempts that would otherwise be repeated** (one line each: what, why it failed); blockers; **one exact next step** someone can start without asking questions.
   - Do NOT: copy source code, paste logs, store transcripts or reasoning, restate the overview in several files, or write secrets/absolute local paths. Never promote your own assumption into a constraint.
4. **Verification.** Record only what you ran: `ais verify run --kind test -- <cmd>` (or `verify add --result unavailable|not-run` / manual with evidence). Anything without a passing record is `implemented` or `not-tested`, never `verified`. Mark a task verified with `ais task set TASK-n verified --verify V-n`.
5. **Finalize.** `ais stamp --ended --agent <name>`, then `ais validate` (fix errors) and `ais budget` (over budget → run `ai-switch-compact` or trim L0/L1).
6. **Git.** Default mode is `manual`: do **not** commit; tell the user the memory files are uncommitted. If the user enabled `checkpoint`/`session` (`ais config get`): `ais commit -m "checkpoint: <summary>" -- PROGRESS.md .ai-switch/...` (lists files explicitly). On exit 3/6, show the reason and stop — do not stage around it. Never push; if the user wants a push, tell them the exact command and let them confirm.
7. **Report** (≤ 10 lines): what was saved (files), status counts, next step, whether committed, anything unverified or uncertain, and: "resume with /ai-switch-start in any agent".

## Rules
- Uncertain? Write `partial` / `not-tested` / "unknown", not a guess.
- Never delete prior history; append or archive.
- If the user is out of quota/context mid-write, a half-finished save leaves live files untouched (atomic writes); `ai-switch-recover` handles the rest.
