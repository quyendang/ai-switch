---
name: ai-switch-recover
description: "Recover an AI coding session that ended without ai-switch-stop, for example after quota or context exhaustion, an agent crash, application shutdown, reboot, network loss, a failed checkpoint write, or switching models mid-task. Reconstructs progress from the last valid checkpoint plus git and the working tree, labels every conclusion as explicit, observed, inferred or unknown, and creates a recovered checkpoint without touching the user's changes."
license: MIT
compatibility: "Optional helper script needs Node.js 18+ and git. Everything also works manually with git and Markdown."
metadata:
  version: "2.0.0"
---

# ai-switch-recover — rebuild state after an interruption

Helper `ais` = `node ../ai-switch/scripts/ai-switch.mjs`; see [protocol](../ai-switch/references/protocol.md). **Never discard, reset, stash, clean, checkout over, or overwrite any user change.** Do not run builds/tests that modify state or deploy anything.

## Steps
1. **Evidence.** `ais recover` (read-only). It reports the last valid checkpoint (from `PROGRESS.md` or older git revisions of it), commits since its baseline, files changed since, staged/unstaged/untracked files newest-first, verification staleness, tasks owned/in progress, leftover temp files. Merge/rebase in progress or detached HEAD → report it; do not resolve it for the user.
2. **Inspect.** Read `git diff` (and `--cached`) for the dirty files that matter, bounded to the task's area; open untracked files that look like new work. Check which "remaining" items from the checkpoint are now visibly present in code. Use `ais scan` before quoting anything from odd files; never print suspected secrets.
3. **Reconstruct** progress per item with provenance:
   - `explicit` — stated by the user or written in memory (still unverified)
   - `observed` — seen in git/files/command output now
   - `inferred` — your reasoning; write the evidence ("file X has half-finished function Y")
   - `unknown` — say so; ask the user instead of guessing
   Contradictions (checkpoint says done, code disagrees; two memory entries conflict; verification stale) are listed, not silently resolved. Never invent user intent, decisions, test results or completion; never create constraints from inferences.
4. **Write a recovered checkpoint** via `ais write` (same files as stop), items labelled `[explicit]`/`[observed]`/`[inferred]`/`[unknown]`; statuses conservative (`partial`, `not-tested`). Then `ais stamp --recovered --agent <name>` and `ais validate`.
5. **Report** (≤ 15 lines): last good checkpoint and its age; what changed since (observed); reconstructed progress with labels; uncertainties/questions for the user; proposed next action. Ask before continuing.

## No checkpoint at all
Use git history, the diff, and the user's recollection. Everything is `observed`/`unknown`; ask the user for the goal and requirements and record them as explicit only after they answer.

## Rules
- Prefer asking over guessing when the answer is cheap for the user to give.
- Commit nothing unless the user's git mode and request allow it; recovery output is memory files only.
