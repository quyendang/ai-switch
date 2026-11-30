# Changelog

## [2.1.0] — unreleased

Reliability, safety and context-efficiency release. Backward compatible with 1.x and 2.0 memory files.

### Self-healing (resilience to recoverable agent mistakes)
- **Real incident:** an agent wrote the checkpoint archive to an unsupported path, found the right one, then stopped because the protocol said "exit 3 = stop". Now: errors carry a **class** (`recoverable` / `reconcile` / `critical` / `blocked` / `partial`), `try:` hints and valid paths (`--json` → `error.class`, `error.suggest`); the protocol and all six skills say to act on the class, retry recoverable errors at most twice, and stop only for `critical`.
- `write` re-roots a wrongly placed archive path (`docs/archive/x.md`, `archive/x.md`, …) to `.ai-switch/archive/…` automatically (reported as `corrected`; never for escapes/symlinks/absolute paths; never overwrites).
- `finalize` reports **COMPLETE** (0) / **PARTIAL** (new exit 9: valid minimal checkpoint, optional step failed) / **NOT created**; optional steps never block the checkpoint; a corrupt config cannot block it; `finalize --minimal` for low-quota situations. Did-you-mean for unknown options and commands.
- Concurrency protections are unchanged: hash conflicts still require re-read and reconcile; only re-derived operations (stamp) retry automatically.

### Fixed after independent review of the 2.1 candidate (each has a regression test in `tests/review.test.mjs`)
- **Git argv injection:** a repo-controlled checkpoint `baseline` (e.g. `--output=file`) could reach `git` as an option; baselines must now be bare object ids, otherwise the checkpoint is `corrupt`. All git children run with `GIT_LITERAL_PATHSPECS=1`, and `commit` refuses globs/pathspecs and files that neither exist nor are tracked.
- **`verify --paths`:** scopes are normalised; `..`, absolute paths, globs and non-existent paths are rejected (a scope matching nothing could never go stale); `.` means the whole repository.
- **`migrate --rollback`:** the manifest is untrusted repo content and is re-validated (backup must be in `.ai-switch/backups/`, created paths must be memory files); a failed apply followed by rollback no longer moves pre-existing files; existing STATE/DECISIONS/CONSTRAINTS are never overwritten; a corrupt manifest is a clean error.
- **Scanner:** JWT pattern bounded (no quadratic backtracking); lines of any length are scanned instead of being skipped silently.
- **Context:** agent/branch values are sanitised; symlinked memory is not followed; constraints are no longer dropped (case-insensitive `C2`/`c-003` headings, id-less blocks, whole Lite constraints section, only known metadata lines stripped).
- **Verification:** the log is written only after the record wins its id (lost races retry) and is hashed (`logSha`); the fingerprint is taken **before** the command runs, so a command that edits files makes its own record stale.
- Hardening: untrusted `config.json` values coerced; symlinked `local/` refused; paths with newlines refused; session `start` is atomic under the lock; lock release is token-checked; task text cannot inject via `$&`; internal errors honour `--json`.

### Fixed (defects reproduced against 2.0, each now covered by tests)
- **Installer:** `node install.mjs --workspace claude` (and `--dest DIR claude`) no longer misparses the target; unknown options/targets/missing values are errors; `codex` installs to `.agents/skills` (Codex does not read `.codex/skills`); installs are verified.
- **Git index:** a failed or refused `commit` can no longer disturb the staging area; commits use `git commit --only` so other staged files and partial staging are preserved, and a requested file that already has staged changes is refused instead of risked.
- **Sessions:** two starts by the same agent no longer silently overwrite one live session; ids are unique per start and sessions are per worktree.
- **Scanner:** secrets after 2 MB or in lines > 4000 chars were silently reported as clean; scanning is chunked and every file gets an explicit outcome (skipped/unsupported/unreadable are never "clean").
- `.ai-switch` existing no longer flips Lite to Advanced; `write` of a path named `.ai-switch` is refused; secrets typed into a verification command line are redacted before being stored; a verification log id could mismatch its record id.

### Added
- `ais read` + `write --expect-hash H|none`: compare-and-swap under a cross-process lock in the git dir; stale-lock recovery; file mode preserved.
- Verification provenance (executed/manual/imported/claimed) × result × content-based freshness (`--paths` scoping); task-scoped evidence required to mark a task verified; risky-command refusal and timeouts for `verify run`.
- `security=strict`; configurable `scanAllow`; wider prompt-injection heuristics; redaction.
- `ais context` (budgeted, deterministic, read-only), `finalize`, `doctor`, `gc`, `snapshot`, `diff`, `history`.
- Migration manifest written before changes (interrupted migrations are detected and roll back).
- Optional, opt-in hooks (`hooks print`, `hook`), agent-specific output formats.
- Installer targets `cursor`, `opencode`, `copilot`; `docs/COMPATIBILITY.md`.
- 79 tests (was 30) incl. real-process concurrency; benchmark scenarios A–H.

### Changed
- Helper split into `skills/ai-switch/scripts/lib/*.mjs` (CLI entry point unchanged).
- Skills rewritten shorter; they use `context`, `read`/`write --expect-hash`, `finalize`, sessions.
- Token estimator is class-based (ASCII/code/CJK/accented/other) with a safety margin; still an estimate.
- `verify add --result pass` needs `--cmd`, `--evidence` or `--source`, and is recorded as `claimed` unless `--provenance manual` (or `import`). Freshness (`current`/`stale`/`unknown`) replaces the old `stale` field in `verify status --json`.
- `task claim` requires a registered session id; `session end` is now `session release` (`end` still works).
- Checkpoints written by 2.1 carry `fpv:2` and an id; fingerprints are content-based and independent of HEAD (2.0 checkpoints are still understood).
- CI matrix adds Node 20; README/COMPATIBILITY state exactly what was and was not verified.

### Migration notes
No action needed for existing files. `.ai-switch/local/session.json` (2.0) is ignored; start a new session. Re-stamp (`ais stamp`) to upgrade a 2.0 checkpoint's fingerprint.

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
