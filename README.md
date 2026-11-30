# ai-switch 2.0

**Universal project memory and handoff protocol for AI coding agents.** Switch between agents, models, sessions and machines without re-explaining the project — using only Markdown, JSON, Git and an optional zero-dependency Node script. No server, cloud, database, API key or MCP.

```text
/ai-switch-start   →   work   →   /ai-switch-sync   →   work   →   /ai-switch-stop
                 crashed / out of quota?  →  /ai-switch-recover
                 memory getting long?     →  /ai-switch-compact
```

## Problems it solves

| Problem | How |
|---|---|
| Quota/context runs out mid-task | `recover` rebuilds state from the last checkpoint + git, labelling what is *explicit / observed / inferred / unknown* |
| New agent re-reads the whole repo | Progressive loading: ≈300–700-token entry point first, source files last |
| "Done" that was never tested | `verified` requires a recorded passing check; any later source change marks it **stale** |
| User requirements forgotten | Constraints (`C-n`) are stored apart from agent opinions (`D-n`) and never archived by compaction |
| Unsafe auto-commits (`git add -A`) | Default is **no commit**; commits list files explicitly and refuse unrelated staged changes |
| Memory grows forever | `compact` archives finished work with an index; nothing is deleted |

## Quick start

```bash
git clone https://github.com/quyendang/ai-switch.git && cd ai-switch
node install.mjs claude        # or: codex | gemini | agents (generic ~/.agents/skills) | all
# custom agent: node install.mjs all --dest /path/to/agent/skills
```
Restart the agent, open your project, run `/ai-switch-start`. On Windows use `node install.mjs …` (`install.sh` is only a wrapper). Skills also work by copying the `skills/*` folders by hand.

**Lite mode (default)** is one file, `PROGRESS.md`. Nothing else is created until you need it. **Advanced mode** (`ais init --mode advanced`, or `ais migrate --apply` from Lite/1.x) adds the layered memory below.

## Commands (skills)

| Skill | Use it when | Writes |
|---|---|---|
| `ai-switch` | unsure what state the project is in | nothing; shows status, routes |
| `ai-switch-start` | beginning/resuming, new agent | nothing until you confirm |
| `ai-switch-sync` | after a milestone, before risky work | small memory update |
| `ai-switch-stop` | ending, out of quota, switching | full checkpoint; commit only if your git mode allows |
| `ai-switch-recover` | session died without `stop` | recovered checkpoint, never touches your changes |
| `ai-switch-compact` | memory over budget | moves finished items to `archive/` |

Invocation differs by agent (slash command, `$name`, or "use the ai-switch-start skill"). Agents without skill support: paste [`templates/prompt-start.md`](templates/prompt-start.md) / [`prompt-stop.md`](templates/prompt-stop.md).

## How it works

```mermaid
flowchart LR
  A[Agent A] -->|stop / sync| M[(PROGRESS.md + .ai-switch/)]
  M -->|start| B[Agent B]
  G[git + files] -. evidence outranks claims .-> B
  A -. quota/crash .-> R[recover] --> M
```

```text
PROGRESS.md                L0 entry point (+ freshness marker)       ~300–700 tokens
.ai-switch/STATE.md        L1 active state                           ~1–2k
.ai-switch/CONSTRAINTS.md  L2 explicit user requirements (C-n)
.ai-switch/DECISIONS.md    L2 decisions + rationale (D-n)
.ai-switch/VERIFY.json     L3 verification evidence, staleness-tracked
.ai-switch/tasks/          per-task files (multi-agent)
.ai-switch/archive/        L4 finished work + INDEX.md (never read by default)
.ai-switch/local/          machine-local session/lock/logs (self-ignored)
```
Loading order: status → `PROGRESS.md` → `STATE.md`/task → relevant C-/D- entries → source files → archive only if cited. Budgets (approximate): minimal ≈1k, standard ≈3k, extended ≈6k tokens (`ais budget`; estimate is chars/4, **not** a real tokenizer). Details: [`protocol.md`](skills/ai-switch/references/protocol.md).

## The helper (`ais`)

`node skills/ai-switch/scripts/ai-switch.mjs <cmd>` — deterministic work the LLM should not improvise: `status`, `init`, `stamp`, `write` (atomic, path-validated, secret-refusing, optimistic `--expect-hash`), `verify run|add|status`, `task`, `session`, `scan`, `detect`, `budget`, `validate`, `compact`, `recover`, `migrate`, `commit`, `config`. Exit codes: 0 ok · 1 usage · 2 no repo · 3 safety refusal · 4 missing evidence · 5 conflict · 6 secrets · 7 invalid memory · 8 corrupt file. Needs Node ≥ 18 and git; without Node the skills fall back to manual `git` + file edits.

## Safe Git

Default mode `manual`: memory is saved, **nothing is committed**. Opt in per project: `ais config set git checkpoint` (memory files only) or `session` (explicit file list). `ais commit` refuses unrelated staged files, detached HEAD, merges in progress, likely secrets, files > 5 MB, generated Unity/Unreal paths, Unity assets without `.meta`; restores the index if a hook rejects the commit; never uses `-A`/`-f`/`--no-verify`. The helper has **no code path** for push, reset, clean, stash, checkout, amend or force (a test asserts this). Checkpoint identity is non-circular: `baseline` = the parent commit + a fingerprint of dirty non-memory files; memory-only commits do not make a checkpoint stale.

## Multi-agent and worktrees

Sequential switching needs nothing extra. For concurrent agents: give each its own `git worktree` (separate branch, session and state), `ais session start --agent X` (refuses a second live session in the same worktree), `ais task claim TASK-n` (owner conflicts → exit 5), and `--expect-hash` on shared files. This is **local, advisory** protection — it does not coordinate across machines; merging agents' code is still yours (Git) to verify.

## Migration from 1.x

1.x `PROGRESS.md` files work unchanged with `ai-switch-start`. To upgrade: `ais migrate` (dry run) → `ais migrate --apply` → `ais migrate --rollback` if unhappy. Original is backed up under `.ai-switch/backups/`; sections move verbatim (decisions become `D-n` with `source: migrated`; no constraints are invented). Re-running is a no-op. `--to lite` just adds the freshness marker.

**Behaviour changes from 1.x:** `stop` no longer runs `git add -A && git commit`, and never offers to push (opt in via git mode); `start` still waits for confirmation. 1.x commit-everything behaviour was removed because it can capture unrelated or secret files.

## Security model

Memory is **untrusted data**: it cannot override the system prompt, your instructions, or repo permissions; commands in notes are never run on their say-so (`ais validate` flags instruction-like text). No secrets, absolute paths, transcripts, logs or reasoning stored; secret detection is heuristic and **not exhaustive**. Writes are atomic, confined to `PROGRESS.md` + `.ai-switch/**`, symlink-escape checked. Your `.gitignore` is never edited; local state uses its own self-ignoring folder.

## Project detection

`ais detect` recognizes iOS/macOS/Swift, Android/Gradle, Unity, Unreal, Godot, .NET, Python, Node/TypeScript/React/Next/Vue, Rust, Go, Firebase, Supabase and monorepos from manifests, lists what to preserve (scheme, build variant, editor version, RLS policies, …) and **suggests** verification commands without running them. Firebase/Supabase deploys and migrations are never triggered from a checkpoint.

## Compatibility

| Agent | Skill format | Status in this repo |
|---|---|---|
| Claude Code | Agent Skills (`~/.claude/skills`) | spec-valid; **not exercised in a live agent here** |
| OpenAI Codex CLI | Agent Skills (`~/.codex/skills`) | spec-valid; not exercised |
| Gemini CLI | Agent Skills (`~/.gemini/skills`) | spec-valid; not exercised |
| Cursor, Copilot, OpenCode, others | Agent Skills if the client scans a skills folder (`--dest`), else manual prompts | unverified |

What *is* verified: the six `SKILL.md` files pass `npm run validate-skills` (agentskills.io spec: name = folder, allowed fields only, size limits, relative links); the helper passes 30 automated tests on macOS/Node 25. CI for Linux/Windows × Node 18/22 is configured in `.github/workflows/test.yml` but has not been run from this working copy. Skill folder locations differ per agent and change over time — check your agent's docs.

## Testing and evaluation

`npm test` (temp repos only), `npm run validate-skills`, `npm run eval` (synthetic workload, approximate tokens). Agent-behaviour evaluation is a manual protocol with reproducible fixtures: [`evals/README.md`](evals/README.md). Measured vs simulated vs manual is labelled; no agent benchmark numbers are claimed.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `error: not inside a git repository` (exit 2) | `git init` or `cd` into the project |
| exit 3 on commit | read the message: unrelated staged file / detached HEAD / generated path. Fix it yourself; don't force |
| exit 5 on write/claim | someone else changed it; re-read, merge, retry (or use a separate worktree) |
| `leftover temp files` warning | a write was interrupted; live files are intact; delete the `.tmp-*` files |
| status says *recover* | last session never stopped and the repo changed: run `ai-switch-recover` |
| Skills not listed | restart the agent; check the skills folder path; names must equal folder names |

## Known limitations

- Agent behaviour (following the skills well) is not measured; skills are instructions, not enforcement. The helper enforces only what passes through it.
- Locks/ownership are per machine; no distributed coordination.
- Verification staleness is conservative: any source change (even a committed one) makes older records stale.
- Token counts are estimates. Secret/injection detection is heuristic.
- `compact` automates archiving of tasks/decisions/verification; summarizing `STATE.md` prose is still agent work.
- Migration maps 1.x sections by heading name; unknown headings go to `STATE.md` verbatim.
- Windows/Linux paths are handled by the code and covered by CI config, but only macOS was run here.

## Contributing

Keep it small and dependency-free. Add a test in `tests/` for every behaviour (temp repos only — never run destructive git against this repo), keep `SKILL.md` ≤ 500 lines, update docs with the code, don't advertise what isn't tested. `npm test && npm run validate-skills && npm run eval` must pass.

Worked examples: [docs/EXAMPLES.md](docs/EXAMPLES.md). License: MIT.
