---
name: ai-switch-stop
description: "Safely save the current development session so another AI agent, model, or machine can continue. Use when the user is ending a session, ran out of quota or context, wants to switch agents, or says ai-switch stop, save progress, checkpoint, or hand off. Records task state, requirements, decisions, failures, blockers, verification evidence and the exact next step, writes with conflict detection, and commits only if the user's git mode allows it."
license: MIT
compatibility: "Optional helper script needs Node.js 18+ and git. Everything also works manually with git and Markdown."
metadata:
  version: "2.1.0"
---
# ai-switch-stop — save and hand off

`ais` = `node ../ai-switch/scripts/ai-switch.mjs`. Formats and rules: [protocol](../ai-switch/references/protocol.md).

## Steps

1. **Facts, not memories.** `ais status`, `git status --short`, `git diff --stat`. List changed files from git. Mark changes you did not make as "user/other".
2. **Init if needed.** No `PROGRESS.md` → `ais init` (Lite). `--mode advanced` only if `.ai-switch/` layers exist or the user asks.
3. **Update memory with conflict detection.** For each file: `ais read <path>` (gives `hash` + content), merge your changes into the content, then `ais write <path> --expect-hash <hash> < new-content`. Exit 5 = someone else changed it: re-read, merge their change, write again (never reuse the new hash with your old content; at most twice).
   - **PROGRESS.md** (≤ ~700 tokens): overview, current task + status, blockers, next action, pointers; in Lite also short Constraints / Decisions lists.
   - **Advanced:** STATE.md (objective, active task + acceptance criteria, done, remaining, relevant files, known issues, next action), CONSTRAINTS.md, DECISIONS.md, task files.
   - Record: completed vs incomplete (status words); **new user requirements** as C-n quoting the user (`source: user`); decisions D-n with rationale and rejected alternatives (`source: agent` unless the user decided); **failed attempts worth not repeating**; blockers; **one exact next step**.
   - Never: copy code, paste logs, store transcripts/reasoning, repeat the overview in several files, write secrets or absolute local paths, or promote your assumptions into constraints.
4. **Evidence.** Record only what you ran: `ais verify run --kind test --task TASK-n [--criteria AC-1] -- <cmd>`. Unavailable → say so (`verify add --result unavailable`). Without an executed, current, task-matching pass a task is `implemented` / `not-tested`, never `verified` (`ais task set TASK-n verified --verify V-n`).
5. **Finalize.** `ais finalize --agent <name> [--session <id>]` validates memory, stamps a clean-stop checkpoint, takes a local snapshot, releases your session, and — only if git mode is `checkpoint`/`session` — commits the memory files. Exit 0 = COMPLETE. Exit 9 = PARTIAL: the checkpoint is valid; report the failed optional steps. Exit 7 = "NOT created": apply the `try:` hints (≤ 2 attempts) or, if low on quota, `ais finalize --minimal`. Over budget → `ai-switch-compact`.
6. **Git.** Default `manual`: nothing is committed; tell the user the memory files are uncommitted. Code commits happen only when the user asked: `ais commit -m "…" -- <files>` (explicit list). A commit refusal never invalidates the checkpoint: report it, do not stage around it. Never push — give the user the exact command instead.
7. **Report** (≤ 10 lines): files saved, status counts, next step, committed or not, what is unverified/uncertain, "resume with ai-switch-start in any agent".

## Rules
- Uncertain → `partial` / `not-tested` / "unknown", not a guess.
- Never delete history; append or archive.
- Writes are atomic per file; if you are cut off mid-save, live files are intact and `ai-switch-recover` handles the rest.
- **Errors:** read the `class:` line (or `--json` `error.class`), not just the exit code. `recoverable`/`reconcile` → apply the `try:` hints and retry (≤ 2 times, no user prompt needed); `critical` → stop and tell the user; do not work around it. Details: [protocol](../ai-switch/references/protocol.md).
- Wrong archive location? `ais write` re-roots it under `.ai-switch/archive/` for you; do not stop or ask. Report COMPLETE / PARTIAL / NOT created exactly as `finalize` printed it.
