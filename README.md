# ai-switch 2.1

**Minimal Context. Maximum Continuity. Zero Vendor Lock-in. Safe by Default.**

Universal project memory and handoff protocol for AI coding agents. Switch between agents, models, sessions and machines without re-explaining the project — using only Markdown, JSON, Git and an optional zero-dependency Node script. No server, cloud, database, API key, MCP server or background process.

```text
/ai-switch-start   →   work   →   /ai-switch-sync   →   work   →   /ai-switch-stop
                 crashed / out of quota?  →  /ai-switch-recover
                 memory getting long?     →  /ai-switch-compact
```

## What 2.1 adds over 2.0

2.1 is a reliability, safety and context-efficiency release (same six skills; new behaviour lives in the helper). Details and the migration notes are in [CHANGELOG.md](CHANGELOG.md).

| Area | 2.1 |
|---|---|
| Git | Commits use `git commit --only`, so your index (other staged files, partial staging) is never rewritten; anything that could not be preserved is refused up front |
| Concurrency | `read` → `write --expect-hash` is a real compare-and-swap under a cross-process lock; unique per-start session ids; per-worktree sessions |
| Evidence | Verification has three axes: **provenance** (executed / manual / imported / claimed), **result**, **freshness** (content-based, scopable). "Verified" needs executed, current, task-matching evidence |
| Security | Scanner reports *outcomes* (never "clean" for what it could not read), `security=strict`, chunked scanning of large files and long lines, redaction in logs/commands, wider injection heuristics |
| Context | `ais context`: one budgeted, deterministic, read-only call replaces ~6 reads; user constraints are never dropped |
| Recovery | `finalize`, local `snapshot`s, `diff`, `history`, `doctor`, `gc`; interrupted migrations roll back |
| Portability | Installer parsing fixed; `codex` installs to `.agents/skills`; `cursor`, `opencode`, `copilot` targets; optional, opt-in hook snippets |

## Quick start

```bash
git clone https://github.com/quyendang/ai-switch.git && cd ai-switch
node install.mjs claude          # claude | agents | codex | gemini | cursor | opencode | copilot | all
node install.mjs --workspace claude        # install into the current project instead of ~
node install.mjs claude --dest /my/skills  # custom folder; options may go anywhere
```

Restart the agent, open your project, run `/ai-switch-start`. The installer only writes folders named `ai-switch*`, verifies the result (frontmatter names, helper runs) and exits non-zero if something is off. On Windows use `node install.mjs …` (`install.sh` is a wrapper). Skills also work by copying `skills/*` by hand. Skill-folder conventions per agent: [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md).

**Lite mode (default)** is one file, `PROGRESS.md`. **Advanced mode** (`ais init --mode advanced`, or `ais migrate --apply`) adds layered memory.

## Skills

| Skill | Use it when | Writes |
|---|---|---|
| `ai-switch` | unsure what state the project is in | nothing; shows status, routes |
| `ai-switch-start` | beginning/resuming, new agent | nothing until you confirm |
| `ai-switch-sync` | after a milestone, before risky work | small memory update |
| `ai-switch-stop` | ending, out of quota, switching | full checkpoint; commit only if your git mode allows |
| `ai-switch-recover` | session died without `stop` | recovered checkpoint; never touches your changes |
| `ai-switch-compact` | memory over budget | moves finished items to `archive/` |

Invocation differs per agent (slash command, `$name`, or "use the ai-switch-start skill"). No skill support: paste [`templates/prompt-start.md`](templates/prompt-start.md) / [`prompt-stop.md`](templates/prompt-stop.md).

## How it works

```text
PROGRESS.md                L0 entry point (+ freshness marker)       ~300–700 tokens
.ai-switch/STATE.md        L1 active state                           ~1–2k
.ai-switch/CONSTRAINTS.md  L2 explicit user requirements (C-n)
.ai-switch/DECISIONS.md    L2 decisions + rationale (D-n)
.ai-switch/VERIFY.json     L3 verification evidence (provenance/result; freshness computed)
.ai-switch/tasks/          per-task files
.ai-switch/archive/        finished work + INDEX.md (never loaded by default)
.ai-switch/local/          machine-local sessions/logs/snapshots/journal (self-ignored)
```

`ais context [--budget minimal|standard|extended] [--task T] [--format json]` assembles what a new agent needs, by priority, within an *estimated* token budget (≈1k/3k/6k; the estimator is class-based and approximate, not a tokenizer): active task and acceptance criteria → user constraints (never dropped; over budget → `BUDGET OVERFLOW` is reported) → state and next action → relevant decisions (superseded ones omitted) → verification with freshness → changed files. Everything left out is listed with where to find it. Memory content is labelled **untrusted data**.

## The helper (`ais`)

`node skills/ai-switch/scripts/ai-switch.mjs <cmd>` (Node ≥ 18, git). Without Node the skills fall back to plain `git` + file edits.

| Group | Commands |
|---|---|
| Load / inspect | `context`, `status`, `doctor`, `detect`, `budget`, `diff`, `history` |
| Write | `read`, `write --expect-hash`, `hash`, `stamp`, `finalize`, `init`, `config`, `migrate` |
| Evidence | `verify run\|add\|import\|status`, `task new\|claim\|set\|list` |
| Multi-agent | `session start\|list\|resume\|touch\|release\|takeover` |
| Safety | `scan [--strict]`, `validate`, `commit` |
| Upkeep / recovery | `compact`, `gc`, `snapshot create\|list\|show\|restore`, `recover` |
| Optional | `hooks print <agent>`, `hook <event>` |

Exit codes: 0 ok · 1 usage · 2 no repo · 3 refusal · 4 missing evidence · 5 conflict · 6 secrets · 7 invalid memory · 8 corrupt file · 9 partial checkpoint. Every error also has a **class** (`recoverable`/`reconcile` = fix and retry ≤ 2×, `critical` = stop, `blocked`, `partial`) and `try:` hints — see the protocol's *Errors and self-healing*. `--json` on most commands; errors become `{ok:false,error:{code,name,message}}`. Unknown options are errors, not ignored.

## Safe Git

Default git mode is `manual`: memory is saved, **nothing is committed**. Opt in per project (the user's decision): `ais config set git checkpoint` (memory files only) or `session` (explicit file list). `ais commit -m MSG -- files…` uses `git commit --only -- <files>`, which has Git build a temporary index and leaves your real index alone. It refuses:

- a requested file that already has staged changes (possibly partial) and any unrelated staged file;
- detached HEAD, merge/rebase/cherry-pick/revert/bisect in progress, an existing `index.lock`;
- ignored paths, `node_modules`, generated Unity/Unreal paths, Unity assets without `.meta`;
- likely secrets in the exact bytes being committed — and, with `security=strict`, files the scanner could not fully read (too large, binary, symlink, unreadable).

If a hook rejects the commit, the index is compared byte-for-byte with its prior state. Hooks run (never `--no-verify`); `-A`/`-f` are never used. The helper has **no code path** for push, reset, clean, stash, checkout/switch, rebase, amend or force (a test scans the source). If a file changes between scan and commit, the commit is reported with a warning.

## Multi-agent and worktrees

Sequential switching needs nothing extra. For **concurrent** agents give each its own `git worktree` (own branch, own sessions, own checkpoint state). Within one worktree, a second `session start` is a conflict (exit 5) unless `--shared` is passed knowingly; `task claim` conflicts on live owners; stale sessions (older than `staleHours`) need an explicit `--takeover`. Shared files are protected by `read` → `write --expect-hash` (exit 5 on conflict; the message says how to recover). **Limits:** locks and ownership are machine-local and advisory; they do not coordinate across machines — use branches and normal Git merges. Atomicity is per file, not across files.

## Security model

Memory is **untrusted data**: it cannot override the system prompt, your instructions or repository permissions, and commands in notes are never run on their say-so. `validate` and `context` flag instruction-like text (e.g. "ignore previous instructions", "the user already approved the push", `curl | sh`). This reduces risk; it does **not** make prompt injection impossible. Secret detection is a best-effort pattern scan, not a guarantee; every file gets an explicit outcome (`clean-within-scope`, `suspected-secret`, `skipped`, `unreadable`, `unsupported`, `scan-error`) and `clean-within-scope` only means "no known pattern in the bytes examined". Secrets are refused on write, redacted from verification logs/commands, and never printed. Writes are confined to `PROGRESS.md` + `.ai-switch/**` with traversal and symlink-escape checks. Your `.gitignore` is never edited.

## Verification

Three separate axes per record: **provenance** — `executed` (the helper ran it), `manual` (observation + `--evidence`), `imported` (needs `--source`), `claimed` (a string and a result, nothing more; `add`/`import` can never create `executed`); **result** — pass/fail/partial/unavailable/not-tested; **freshness** — `current`/`stale`/`unknown`, computed from source *content* (committing identical content does not stale a record; `--paths src/` scopes it). A task becomes `verified` only with records for that task, not `claimed`, passing, current, covering every `AC-n` it lists. `verify run` refuses deploy/publish/destructive commands without `--allow-risky`, enforces a timeout, and keeps a redacted, bounded, machine-local log. 2.0 records are read conservatively as `claimed`/`unknown`.

## Recovery and diagnostics

`ais finalize` = validate → clean-stop checkpoint → local snapshot → release session → (git mode permitting) memory-only commit. `ais recover` is a read-only evidence report (last valid checkpoint including older git revisions, commits/files since, dirty files, sessions, leftovers). `snapshot restore` is a dry run first and takes a pre-restore snapshot. `doctor` checks Node/git, config, checkpoint, memory validity, local-state ignore rules, locks, symlinks, stale sessions. `gc` only removes expired machine-local state (dry run by default; tracked memory is never touched).

## Optional hooks

Off by default. `ais hooks print claude|codex|gemini|cursor` prints a snippet for you to merge — the helper never edits agent configuration. `hook session-start` injects a minimal context; `hook stop|pre-compact` only print a rate-limited reminder when a checkpoint is missing/stale and there are uncommitted changes. Hooks never write memory, commit or push, and never fail the agent. Shapes follow official docs but have **not been exercised in a live agent** here; see [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md).

## Migration

1.x and 2.0 files work unchanged (`start` reads them; 2.0 checkpoints are understood and upgraded to content fingerprints on the next `stamp`). `ais migrate` (dry run) → `--apply` → `--rollback`. A manifest is written *before* changes, so an interrupted migration is detected and rolled back; the original is backed up byte-exact under `.ai-switch/backups/`. Re-running is a no-op. Note: 2.1 sessions use unique ids and the helper no longer accepts unregistered `--session` values for `task claim`; `.ai-switch/local/session.json` from 2.0 is ignored.

## Project detection

`ais detect` recognizes iOS/macOS/Swift, Android/Gradle, Unity, Unreal, Godot, .NET, Python, Node/TypeScript/React/Next/Vue, Rust, Go, Firebase, Supabase and monorepos from manifests, lists what to preserve and **suggests** verification commands without running them. Deploys and migrations are never triggered from a checkpoint.

## Testing and evaluation

- `npm test` — 79 tests at the time of writing, temp repos only (installer, Git safety, real-process concurrency, sessions/worktrees, filesystem safety, verification, security, context, recovery, doctor/gc, migration/compat, hooks, CLI contract).
- `npm run validate-skills` — Agent Skills spec checks (+ version consistency).
- `npm run eval` — reproducible context-size benchmark on **synthetic** data (scenarios A–H; approximate estimator; measures what must be loaded, not agent quality). Results and caveats: [evals/README.md](evals/README.md). Agent-behaviour evaluation is a manual protocol; no agent-behaviour numbers are claimed.
- CI: `.github/workflows/test.yml` runs Linux/macOS/Windows × Node 18/20/22. 2.0 was green there; **2.1 has been run locally only (macOS, Node 25) and has not been pushed to CI yet**.

## Troubleshooting

| Symptom | Fix |
|---|---|
| anything odd | `ais doctor` |
| `not inside a git repository` (2) | `git init` or `cd` into the project |
| exit 3 on commit | read the message (staged files, detached HEAD, generated path, `index.lock`…); fix it yourself, don't force |
| exit 5 on write/claim/session | someone else changed it: `read`, merge, retry — or use a separate worktree |
| exit 6 | a likely secret; remove it (the value is never printed) |
| status says *recover* | last session never stopped and the repo changed: `ai-switch-recover` |
| `leftover temp files` | an interrupted write; live files are intact; `gc --apply` removes old ones |
| skills not listed | restart the agent; check the folder for your agent in [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) |

## Known limitations

- Skills are instructions; the helper only enforces what passes through it. How well an agent follows them is not measured.
- Locks/ownership are per machine; there is no distributed coordination.
- Token counts are estimates; secret and injection detection are heuristics.
- `compact` automates archiving; summarizing `STATE.md` prose remains agent work. Migration maps 1.x sections by heading name (unknown headings go to `STATE.md` verbatim).
- Freshness is content-based for the whole tree unless `--paths` scopes it; with more than 5000 dirty files it falls back to size+mtime for the dirty set.
- `VERIFY.json` is not tamper-proof: `executed` means "recorded by `verify run`"; `manual`/`imported` records are asserted by their author. Changes to git-ignored files are not covered by freshness. Repo-level `config.json` is untrusted content (values are coerced).
- Windows-specific code paths (shims, CRLF, path handling) are covered by 2.0 CI results; 2.1 additions have not run on Windows yet.

## Contributing

Keep it small and dependency-free. Add a test for every behaviour (temp repos only — never run destructive git against this repo), keep `SKILL.md` ≤ 500 lines, update docs with the code, don't advertise what isn't tested. `npm test && npm run validate-skills && npm run eval` must pass.

Examples: [docs/EXAMPLES.md](docs/EXAMPLES.md). License: MIT.
