# Examples

All commands below exist and are covered by `tests/`. `ais` = `node skills/ai-switch/scripts/ai-switch.mjs`. Agent-side steps are what the skills instruct; actual agent behaviour is not benchmarked.

## Claude Code → Codex
1. Claude Code: work, then `/ai-switch-stop`. It writes `PROGRESS.md`, runs `ais verify run …` for what it tested, `ais finalize` (validate, clean-stop stamp, local snapshot). Nothing is committed (default mode).
2. Same working folder: open Codex, invoke `ai-switch-start`. It runs `ais context` (one call: status, constraints, relevant decisions, verification freshness, omitted items), checks claims against `git`, reports ≤ 15 lines and waits.
3. If Codex runs on another machine, commit `PROGRESS.md`/`.ai-switch/` yourself (or `ais config set git checkpoint` then let the agent `ais commit`) and push/pull manually.

## Codex → Gemini CLI
Identical; the only shared state is files + git. If Codex edited code after `stop`, Gemini's `start` sees `freshness=worktree-changed`, lists the changed files, and treats earlier "verified" claims as stale.

## Quota exhausted mid-task (no stop)
```text
$ ais status
checkpoint: ok, … clean-stop=false, freshness=worktree-changed
next: previous session did not stop cleanly and the repo changed since: run ai-switch-recover.
```
New agent: `ai-switch-recover` → `ais recover` lists commits since baseline and dirty files newest-first; the agent reads the diffs, writes a recovered checkpoint with `[observed]/[inferred]/[unknown]` labels, `ais stamp --recovered`. It never resets or stashes your work.

## Switching machines
Machine A: `ai-switch-stop`, then commit memory (`git add PROGRESS.md .ai-switch && git commit`, `git push` — yours to run). Machine B: `git pull`, `ai-switch-start`. `.ai-switch/local/` (sessions, logs) stays on A by design; verification evidence records travel, their logs don't.

## iOS app
`ais detect` → `types: ios, swift`, suggests `xcodebuild test -scheme <SCHEME> …` (scheme/destination must come from the project; it is not guessed). Stop records scheme, target, deployment target, simulator result under *Environment*/*Verification*. Without Xcode available: `ais verify add --kind test --result unavailable --scope "no simulator"` → stays "not tested".

## Unity game
`ais detect` → `unity`. `ais commit` refuses `Library/`, `Temp/`, `Logs/`, `obj/`, `Builds/`, `UserSettings/` and a new asset without its `.meta`. Stop records editor version, build target, active scenes, EditMode/PlayMode results (or "unavailable" if no editor).

## Multiple worktrees
```bash
git worktree add ../app-feature-a -b feature-a
git worktree add ../app-feature-b -b feature-b
# in each folder, each agent:
ais session start --agent claude-code     # prints a unique session id
ais task claim TASK-001 --session <id>     # exit 5 if another live session owns it
```
Each worktree has its own checkpoint freshness and local sessions. Two agents in the *same* worktree: the second `session start` exits 5 unless `--shared` is passed knowingly.

## Two agents edit the same memory file
```bash
ais read .ai-switch/STATE.md                     # hash: abc… + content
ais write .ai-switch/STATE.md --expect-hash abc… < merged.md
# exit 5 → someone else changed it: read again, merge their change into yours, write again
```
