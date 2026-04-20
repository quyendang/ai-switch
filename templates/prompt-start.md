# Manual prompt — Resume from checkpoint (equivalent of /ai-switch-start)

Use this when your AI agent does not support SKILL.md skills. Copy-paste the entire block below at the very start of a new session, before asking for any work.

---

I am resuming a coding project that was previously checkpointed. Before doing ANY work, please restore context from the project files.

## Core rule

Do not start coding or making changes until I explicitly confirm after your status report. This skill is read-only until approved.

## Step 1 — Check environment

```bash
git rev-parse --is-inside-work-tree
git branch --show-current
git log --oneline -10
git status --short
git remote -v
```

If this is not a git repository, tell me — I may be in the wrong directory.

## Step 2 — Read PROGRESS.md

```bash
test -f PROGRESS.md && cat PROGRESS.md || echo "MISSING"
```

**If PROGRESS.md is missing:**

Tell me:

```
⚠️ No PROGRESS.md found at repo root.
Possible reasons:
- Wrong directory (current: `pwd`)
- Different branch (check `git branch -a`)
- Fresh project (no checkpoint exists yet)
```

Then stop and wait for my direction.

**If PROGRESS.md exists:** Read the entire file carefully. Extract:

- Current task
- Status (🚧 / ✅ / ⏸ / ⚠️)
- Last updated timestamp + last agent name
- Todo list (what is done `[x]`, in progress `[~]`, pending `[ ]`)
- Files changed in the last session
- Recent decisions and notes
- Active blockers
- "Next up" list
- Last 3 changelog entries

## Step 3 — Cross-check against git

Verify PROGRESS.md matches git state:

```bash
git log -1 --format="%cd | %s" --date=format:"%Y-%m-%d %H:%M"
git show --stat HEAD
git status --short
```

Look for mismatches:

- PROGRESS.md says "complete" but there are uncommitted changes
- Files in "Files changed" section don't exist on disk
- `git log` is much newer or older than "Last updated" in PROGRESS.md
- Un-pushed commits (`git log @{u}..` if remote exists)

Note any mismatches for the report below.

## Step 4 — Quick environment check (optional)

If the project uses npm / yarn / pnpm:

```bash
test -d node_modules && echo "deps installed" || echo "deps missing"
```

For Python:

```bash
test -f requirements.txt -o -f pyproject.toml && echo "python project detected"
```

Do NOT auto-install anything. Just note the state.

## Step 5 — Produce the resume report

Give me a structured report in this exact format (mirror my language — Vietnamese if I am writing in Vietnamese, etc.):

```
📍 Resume Report

**Project:** [name from README or folder name]
**Last checkpoint:** [timestamp from PROGRESS.md]
**Last agent:** [name from PROGRESS.md]
**Current branch:** [branch name]
**Last commit:** [short SHA] | [message] | [date]

**📊 Status:** [emoji + label from PROGRESS.md]

**📝 Current task:**
[summary from PROGRESS.md]

**✅ Recently completed:**
- [top 3-5 items marked [x]]

**🔄 In progress:**
- [items marked [~]]

**⏳ Pending (next):**
- [top 3 items marked [ ]]

**📂 Files touched last session:**
- [from PROGRESS.md "Files changed", top 5]

**💡 Key decisions:**
- [last 3 entries from "Decisions & notes"]

**⚠️ Active blockers:**
- [from PROGRESS.md "Blockers", or "None"]

**🔍 State check:**
- Git working tree: [clean / has uncommitted changes]
- Mismatches: [none / list them]
- Dependencies: [installed / missing / n/a]

**🎯 Suggested next action:**
[first concrete item from PROGRESS.md "Next up"]

---

Before I continue, please confirm:

1. Is the above state accurate?
2. Should I proceed with the suggested next action, or go a different direction?
3. Any new context I should know (design change, new requirement, bug)?
```

## Step 6 — Wait for confirmation

Do not start working until I respond. I will either:

- Confirm to proceed with the suggested action
- Redirect to a different task
- Correct the state (we will update PROGRESS.md together)
- Ask questions

## Step 7 — When resuming work

Once approved:

- Follow any conventions listed in PROGRESS.md "Decisions & notes"
- Respect any blockers listed
- At the end of this session, save a new checkpoint (use the `/ai-switch-stop` equivalent prompt at `templates/prompt-stop.md`)

## Rules

- Never trust your memory or training over PROGRESS.md. The file is the source of truth.
- Never trust PROGRESS.md over git. If git clearly contradicts the file, flag it.
- Never start making changes without my confirmation.
- Never read or output secrets. If you see something that looks like an API key, warn me and redact it.
- Mirror my language in all output.
