# Manual prompt — save progress (for agents without SKILL.md support)

Paste at the end of a session.

---

I am ending this session. Save a handoff so another AI agent can continue.

1. Run `git status --short` and `git diff --stat`; list changed files from git, not memory.
2. Update `PROGRESS.md` (create it if missing; keep it ≈ 300–700 tokens): current task; status using only `not-started | partial | implemented | verified | failed | blocked | not-tested`; blockers; **one exact next action**; **Constraints** = only things I explicitly told you (quote them, label `C-n`); **Decisions** = `D-n` with rationale and rejected alternatives, marked `source: user` or `source: agent`; failed approaches worth not repeating (one line each).
3. Mark something `verified` only if you ran a check and can name the command and result; otherwise `implemented` or `not-tested`.
4. Never write secrets, tokens, absolute local paths, logs, transcripts, or your reasoning. Do not paste source code.
5. Do not commit, push, or stage anything unless I say so. If I ask for a commit, stage only the files I name (never `git add -A`) and do not include changes you did not make.
6. Reply with ≤ 10 lines: what you saved, what is unverified, the next action.
