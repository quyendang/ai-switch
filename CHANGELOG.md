# Changelog

## [2.0.0] — unreleased draft

### Added
- Skills: `ai-switch-sync`, `ai-switch-recover`, `ai-switch-compact`; `ai-switch` is now a status-aware router.
- Layered project memory (Lite = `PROGRESS.md` only; Advanced = `.ai-switch/` STATE, CONSTRAINTS, DECISIONS, VERIFY, tasks, archive, local) with lazy creation.
- Zero-dependency helper `skills/ai-switch/scripts/ai-switch.mjs` (status, init, stamp, atomic write, verify, tasks, sessions, scan, detect, budget, validate, compact, recover, migrate, commit, config).
- Verification evidence with automatic staleness; "verified" requires a passing record.
- Checkpoint freshness via baseline revision + dirty-content fingerprint (non-circular).
- Provenance labels for recovery (explicit/observed/inferred/unknown); injection-aware trust rules.
- Non-destructive 1.x migration with dry run, backup, idempotence, rollback.
- Project detection profiles; Unity/Unreal generated-path and `.meta` guards.
- Tests (30, temp repos), skill-spec validator, synthetic context benchmark, manual eval scenarios, CI workflow, cross-platform `install.mjs`.

### Changed
- **`ai-switch-stop` no longer runs `git add -A && git commit` and never offers a push.** Default git mode is `manual`; `checkpoint`/`session` modes commit explicit files only.
- `ai-switch-start` loads memory progressively and verifies claims against git/files.
- `SKILL.md` frontmatter quoted, with `license`, `compatibility`, `metadata` (spec fields only).
- `install.sh` is a thin wrapper over `install.mjs` (fixes 1.x `--scope` parsing and `all` operator-precedence bugs).
- Manual prompts in `templates/` rewritten for 2.0.

### Removed
- `skills/ai-switch/references/progress-template.md` (templates now in `skills/ai-switch/assets/templates/`).

### Compatibility
- 1.x `PROGRESS.md` still works with `ai-switch-start`; `ai-switch migrate` is optional.

## [1.0.0] — 2026-04-20
Initial release (`ai-switch`, `ai-switch-stop`, `ai-switch-start`, `PROGRESS.md` template).
