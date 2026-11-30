# ai-switch — Progress

**Status:** implemented
**Current task:** AI-Switch 2.1 and self-healing are merged to main and installed for Claude and Codex
**Next action:** restart Claude Code and Codex, then try a real stop/start cycle; decide whether to tag v2.1.0
**Blockers:** none

## Current task

2.1 (PR #1) and self-healing error handling (PR #2) are merged into `main` (376ea66) with CI green (18/18: Windows, Linux, macOS, Node 18/20/22). Skills reinstalled to ~/.claude/skills and ~/.agents/skills.

## Todo list

- [ ] User: restart agents, run a real ai-switch-stop / ai-switch-start cycle
- [ ] User decision: tag/release v2.1.0 (not done)
- [ ] Optional hooks are untested in a live agent

## Constraints

- C-1 (user): no push, publish, deploy or release without explicit user authorization.
- C-2 (user): no new skills, dependencies or architectural layers; keep it lightweight and backward-compatible.
- C-3 (user): never fabricate test results, measurements or compatibility claims; manual Git mode stays the default.

## Decisions & notes

- D-1 (agent): error classes (recoverable/reconcile/critical/blocked/partial) + exit 9 for partial checkpoints; exit codes otherwise unchanged.
- D-2 (agent): `write` re-roots wrongly placed archive paths under .ai-switch/archive/ (never for escapes/symlinks/absolute, never overwrites).

## Verification

- 101 local tests pass (macOS, Node 25.4); CI 18/18 green on PR #2. Live-agent behaviour (skills, hooks) not tested.

## Files changed this session

- None uncommitted.

## Blockers & issues

- None

## Next up

1. Restart agents; do a real stop/start cycle and see if self-healing hints are followed.

## Changelog

| Date | Agent | Summary |
| 2026-11-30 | claude | Merged 2.1 + self-healing; reinstalled skills |

<!-- ai-switch:meta {"schema":2,"fpv":2,"baseline":"376ea665e84355a06a84e96cd7c7b6c2a69e12f8","fingerprint":"55e99bcd7d2add66","branch":"main","worktree":"4b9b744c","session":null,"agent":"claude","updated":"2026-11-30T15:58:13.594Z","ended":true,"mode":"lite","id":"05afa70ba0"} -->
