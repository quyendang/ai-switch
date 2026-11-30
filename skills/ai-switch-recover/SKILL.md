---
name: ai-switch-recover
description: "Recover an AI coding session that ended without ai-switch-stop, for example after quota or context exhaustion, an agent crash, application shutdown, reboot, network loss, a failed checkpoint write, or switching models mid-task. Reconstructs progress from the last valid checkpoint plus git and the working tree, labels every conclusion as explicit, observed, inferred or unknown, and creates a recovered checkpoint without touching the user's changes."
license: MIT
compatibility: "Optional helper script needs Node.js 18+ and git. Everything also works manually with git and Markdown."
metadata:
  version: "2.1.0"
---
# ai-switch-recover — rebuild state after an interruption

`ais` = `node ../ai-switch/scripts/ai-switch.mjs`; rules: [protocol](../ai-switch/references/protocol.md). **Never discard, reset, stash, clean, check out over, or overwrite any user change.** Do not run builds/tests that modify state or deploy anything.

## Steps
1. **Evidence.** `ais recover` (read-only): last valid checkpoint (from `PROGRESS.md` or older git revisions), commits and files changed since its baseline, dirty files newest-first, verification freshness, active/stale sessions, tasks in progress, leftover temp files, local snapshots. `ais diff` and `ais history` give more. Merge/rebase in progress or detached HEAD → report it; do not resolve it for the user.
2. **Inspect.** Read `git diff` (and `--cached`) for the dirty files that matter, bounded to the task area; open untracked files that look like new work. Check which "remaining" items are now visibly in code. `ais scan` before quoting odd files; never print suspected secrets. A local snapshot (`ais snapshot list`) may hold the last good memory; restoring is a dry run first (`snapshot restore ID`) and takes a pre-restore snapshot.
3. **Reconstruct** per item with provenance: `explicit` (user/memory said it; unverified) · `observed` (seen in git/files/output now) · `inferred` (your reasoning; cite the evidence) · `unknown` (say so; ask). List contradictions; never silently resolve them. Never invent user intent, decisions, test results or completion; never create constraints from inferences.
4. **Write a recovered checkpoint:** `ais read` + `ais write --expect-hash` (same files as stop), items labelled `[explicit]`/`[observed]`/`[inferred]`/`[unknown]`, statuses conservative (`partial`, `not-tested`); then `ais stamp --recovered --agent <name>` and `ais validate`.
5. **Report** (≤ 15 lines): last good checkpoint + age; what changed since (observed); reconstructed progress with labels; uncertainties/questions; proposed next action. Ask before continuing.

## No checkpoint at all
Use git history, the diff, and the user's recollection. Everything is `observed`/`unknown`; ask for the goal and requirements and record them as explicit only after they answer.

## Rules
- Prefer asking over guessing when the answer is cheap for the user to give.
- Commit nothing unless the user's git mode and request allow it; recovery output is memory files only.
- **Errors:** read the `class:` line (or `--json` `error.class`), not just the exit code. `recoverable`/`reconcile` → apply the `try:` hints and retry (≤ 2 times, no user prompt needed); `critical` → stop and tell the user; do not work around it. Details: [protocol](../ai-switch/references/protocol.md).
- A recovered checkpoint is reported as PARTIAL if any step failed; never claim a clean recovery you did not verify.
