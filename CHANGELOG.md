# Changelog

All notable changes to `ai-switch` will be documented in this file.

## [1.0.0] — 2026-04-20

### Added

- Initial release
- `ai-switch` umbrella skill for routing
- `ai-switch-stop` skill: save progress to `PROGRESS.md` + commit + optional push
- `ai-switch-start` skill: read `PROGRESS.md`, cross-check git, produce resume report
- `PROGRESS.md` template in `skills/ai-switch/references/progress-template.md`
- Quick reference card in `skills/ai-switch/references/quick-reference.md`
- Manual usage templates for agents without SKILL.md support (`templates/`)
- Example realistic PROGRESS.md (`examples/`)
- Installation instructions for Claude Code, Codex CLI, Gemini CLI, Cursor, Windsurf, and generic SKILL.md agents

### Tested with

- Claude Code
- Codex CLI (OpenAI)
- Gemini CLI (Google)
- Cursor Composer
