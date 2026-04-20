# ai-switch Quick Reference

## Commands

| Command | Purpose | When to run |
|---|---|---|
| `/ai-switch-stop` | Save progress + commit | End of session, out of quota, switching agent |
| `/ai-switch-start` | Read progress + report | Start of session, after break, after switching |

## Typical handoff flow

```
Agent A (Claude Code)                Agent B (Codex / Gemini / etc.)
─────────────────────                ────────────────────────────────
  work work work
    ↓
  /ai-switch-stop
    ↓
  PROGRESS.md updated
  git commit
  [git push]
    ↓
  [close session]
                                       [open session]
                                        ↓
                                       /ai-switch-start
                                        ↓
                                       Reads PROGRESS.md
                                       Cross-checks git
                                       Reports state
                                        ↓
                                       User confirms
                                        ↓
                                       work work work
```

## What `/ai-switch-stop` writes

- Updates `PROGRESS.md`:
  - Last updated timestamp
  - Current task summary
  - Todo list checkmarks
  - Files changed this session
  - Decisions & notes (appends new)
  - Blockers (current state)
  - Next up (2-3 actions)
  - Changelog (new row)
- Runs `git add -A && git commit`
- Offers to `git push` if remote exists

## What `/ai-switch-start` produces

A structured report with:

- Last checkpoint metadata (when, who)
- Current task summary
- Recent completed / in-progress / pending todos
- Last-touched files
- Key decisions
- Active blockers
- State consistency check (PROGRESS.md vs git)
- Suggested next action
- Waits for your confirmation before doing anything

## Rules

1. PROGRESS.md is **appended**, not overwritten. History is preserved.
2. Every `/ai-switch-stop` creates a git commit. Always.
3. `/ai-switch-start` never modifies files until the user approves.
4. Secrets never go into PROGRESS.md. Use `[REDACTED]` if one slips in.
5. The agent language mirrors the user's (Vietnamese, English, etc.)

## Tips

- Run `/ai-switch-stop` more often than you think you need to. It is cheap.
- If you edit code manually (outside an AI agent), add a note to PROGRESS.md "Decisions & notes" so the next agent does not get confused.
- Push to a remote if you will switch machines. The commit alone is enough on one machine.
- For multi-phase projects, also use an external phase document (like `docs/roadmap.md`). PROGRESS.md tracks current state, the roadmap tracks the plan.
