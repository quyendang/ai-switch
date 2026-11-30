# Agent compatibility

**What this table is:** the skill-folder and hook conventions the installer and `ais hooks print` follow, taken from each agent's *official documentation as fetched during 2.1 development* (docs change; re-check yours). **What it is not:** evidence that the skills work well in a live agent. Nothing here was exercised in a running Claude Code, Codex, Gemini CLI, Cursor, Copilot or OpenCode session. What *is* verified by tests: the six skills satisfy the Agent Skills spec checks in `npm run validate-skills`, and `install.mjs` copies and self-verifies them into the folders below.

| Agent | Skills (project / user) | `install.mjs` target | Frontmatter handling (per docs) | Hooks (per docs) | `ais hooks print` | Live-agent tested |
|---|---|---|---|---|---|---|
| Claude Code | `.claude/skills` / `~/.claude/skills` | `claude` | all fields optional; unknown fields ignored (outside Claude Code only the spec fields are allowed — ours use only those) | yes (`SessionStart`, `PreCompact`, `Stop`, …); settings.json nested `hooks` shape; plain stdout on `SessionStart` becomes context; exec form (`command`+`args`) recommended on Windows | `claude` (exec form) | no |
| OpenAI Codex CLI | `.agents/skills` / `~/.agents/skills` (**not** `.codex/skills`) | `agents`, `codex` (alias) | `name`, `description` | yes; `.codex/hooks.json` or `$CODEX_HOME/hooks.json`, must be reviewed/trusted via `/hooks`; same nested shape | `codex` | no |
| Gemini CLI | `.gemini/skills` or `.agents/skills` / `~/.gemini/skills` or `~/.agents/skills` | `gemini`, `agents` | `name` (should match folder), `description` | yes; `hooks` key in `settings.json`; stdout must be only JSON (`hookSpecificOutput.additionalContext` for SessionStart) | `gemini` (SessionStart only) | no |
| Cursor | `.cursor/skills` or `.agents/skills` / user equivalents (also reads `.claude/skills`, `.codex/skills`) | `cursor`, `agents` | `name` must match folder, `description` | yes; `.cursor/hooks.json`; JSON output (`additional_context` for `sessionStart`) | `cursor` (sessionStart only) | no |
| GitHub Copilot | `.github/skills`, `.claude/skills`, `.agents/skills` / `~/.copilot/skills`, `~/.agents/skills` (per-surface mapping not documented) | `copilot`, `agents` | `name` (must match folder), `description` | yes, but the config shape was not captured in our research | not shipped | no |
| OpenCode | `.opencode/skills`, `.claude/skills`, `.agents/skills` / `~/.config/opencode/skills`, … | `opencode`, `agents` | none required; ID comes from the path | plugins (TS API), no JSON command-hook config | not shipped (use the skills) | no |
| Others | any agent that scans a skills folder: `--dest` | `--dest DIR` | — | — | — | no |

## Things to know

- **Invocation differs.** Claude Code: `/ai-switch-start`; Codex: `/skills` or `$ai-switch-start`; Gemini: the model activates a skill after you approve a prompt (no direct user invocation documented); Cursor/Copilot/OpenCode: see their docs. Where nothing works, paste `templates/prompt-start.md` / `prompt-stop.md`.
- **Hooks are optional and advisory.** They inject a minimal context at session start and print a rate-limited reminder; they never save, commit or push. Whether the output of an exit-0 `Stop`/`PreCompact` hook is visible to the model is agent-dependent and not verified, so the skills never rely on hooks. We do not edit any agent configuration; you merge the printed snippet yourself.
- **Windows.** Hook shells differ (Claude Code defaults to bash, falling back to PowerShell without Git Bash; Cursor uses PowerShell). `ais hooks print claude` uses the exec form to avoid quoting issues; for the others, test the command in your environment.
- **Gemini CLI notice.** The Gemini docs we fetched carried a banner about Gemini CLI being replaced by another CLI for some account tiers (June 2026). Check which product you actually use.
- **Skill locations move.** If your agent's docs differ from this table, trust the docs and use `--dest`.

## Sources (fetched during 2.1 development)

agentskills.io specification and client guide; code.claude.com (skills, hooks); Codex docs (build-skills, hooks, at learn.chatgpt.com after redirect from developers.openai.com); geminicli.com (skills, hooks); cursor.com/docs (skills, hooks); code.visualstudio.com and docs.github.com (Copilot skills/hooks; the hooks pages were only partially captured); opencode.ai (skills, plugins). Fetched through automated summarization, so details may be incomplete.
