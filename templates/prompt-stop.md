# Manual prompt — Save progress (equivalent of /ai-switch-stop)

Use this when your AI agent does not support SKILL.md skills. Copy-paste the entire block below into the chat at the end of a session.

---

I am about to end this AI coding session. Before I close, please save the current project progress so that a different AI agent can continue the work later.

Follow these steps:

## Step 1 — Check environment

Run these commands and show me the output:

```bash
git rev-parse --is-inside-work-tree
git branch --show-current
git status --short
git log --oneline -5
```

If this is not a git repository, stop and tell me. I will run `git init` first.

## Step 2 — Locate PROGRESS.md

Check if `PROGRESS.md` exists at the repo root:

```bash
test -f PROGRESS.md && cat PROGRESS.md || echo "MISSING"
```

If it exists, read it. If not, you will create one in the next step.

## Step 3 — Summarize this session

Based on our conversation, compile:

- What I asked you to do
- What files were created or modified (cross-check with `git diff --stat` and `git ls-files --others --exclude-standard`)
- What is completed vs still in progress
- Any decisions we made
- Any blockers or tech debt
- What the logical next step is

Be specific and factual. Mark anything uncertain with "(verify with user)".

## Step 4 — Update PROGRESS.md

If PROGRESS.md exists, update these sections (do NOT delete existing history, only append):

1. Header: update `Last updated` and `Last agent`
2. Status emoji if state changed (🚧 / ✅ / ⏸ / ⚠️)
3. Current task summary
4. Todo list: mark completed `[x]`, in-progress `[~]`, pending `[ ]`
5. Files changed this session (reset with current session files)
6. Decisions & notes (APPEND, do not delete)
7. Blockers & issues (update current state)
8. Next up (2-3 concrete actions)
9. Changelog (APPEND new row with date, agent name, 1-line summary)

If PROGRESS.md does not exist, create it using this template:

```markdown
# Project Progress

**Last updated:** [YYYY-MM-DD HH:MM]
**Last agent:** [your agent name]
**Status:** 🚧 In progress

## Current task
[summary]

## Todo list
- [x] Completed item
- [~] In progress item
- [ ] Pending item

## Files changed this session
- `path/to/file.ext` — [what changed]

## Decisions & notes
- [date] [decision]

## Blockers & issues
- None

## Next up
1. [concrete action]
2. [concrete action]

## Changelog
| Date | Agent | Commit | Summary |
|---|---|---|---|
| [YYYY-MM-DD] | [agent] | [SHA] | [summary] |
```

## Step 5 — Commit everything

Stage and commit all changes:

```bash
git add -A
git status --short
git commit -m "checkpoint: [brief description]

Session summary:
- [key accomplishment 1]
- [key accomplishment 2]

Next up: [what's next]

Agent: [agent name]"
```

If there is a remote configured (`git remote -v` shows one), offer to push.

## Step 6 — Final report

Tell me:

```
✅ Progress saved.

📝 PROGRESS.md updated with: [what changed]
💾 Committed: [short SHA]
🌿 Branch: [name]
🚀 Pushed: yes/no

🎯 Next agent should:
  1. [action]
  2. [action]

To resume in another AI, paste the resume prompt (templates/prompt-start.md in the ai-switch repo).
```

## Rules

- Never delete existing PROGRESS.md history.
- Never include secrets (API keys, passwords, tokens). If you see any, mark `[REDACTED]` and warn me.
- Never bypass git hooks with `--no-verify`.
- Never force-push.
- Be honest about uncertainty. Use `[~]` for partial progress.

Mirror my language in the final report (I am writing in [English / Vietnamese / other]).
