#!/usr/bin/env bash
# ai-switch universal installer
# Usage: ./install.sh [claude|codex|gemini|cursor|all] [--scope user|workspace]

set -e

AGENT="${1:-all}"
SCOPE="${2:---scope=user}"

# Detect script location
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SKILLS_SRC="$SCRIPT_DIR/skills"

if [ ! -d "$SKILLS_SRC" ]; then
  echo "❌ Error: skills/ directory not found at $SKILLS_SRC"
  echo "   Make sure you are running this script from the ai-switch repo root."
  exit 1
fi

install_to() {
  local target="$1"
  local label="$2"

  mkdir -p "$target"
  cp -r "$SKILLS_SRC"/* "$target/"
  echo "✅ Installed ai-switch skills to $label ($target)"
}

case "$AGENT" in
  claude)
    if [[ "$SCOPE" == *"workspace"* ]]; then
      install_to "./.claude/skills" "Claude Code (workspace)"
    else
      install_to "$HOME/.claude/skills" "Claude Code (user)"
    fi
    ;;
  codex)
    if [[ "$SCOPE" == *"workspace"* ]]; then
      install_to "./.codex/skills" "Codex CLI (workspace)"
    else
      install_to "$HOME/.codex/skills" "Codex CLI (user)"
    fi
    ;;
  gemini)
    if command -v gemini >/dev/null 2>&1; then
      echo "ℹ️  Gemini CLI detected. Using built-in installer..."
      if [[ "$SCOPE" == *"workspace"* ]]; then
        gemini skills link "$SKILLS_SRC" --scope workspace
      else
        gemini skills link "$SKILLS_SRC"
      fi
      gemini skills reload 2>/dev/null || true
      echo "✅ Installed via gemini skills. Run 'gemini skills list' to verify."
    else
      # Fallback: direct copy
      if [[ "$SCOPE" == *"workspace"* ]]; then
        install_to "./.gemini/skills" "Gemini CLI (workspace)"
      else
        install_to "$HOME/.gemini/skills" "Gemini CLI (user)"
      fi
    fi
    ;;
  cursor)
    install_to "./.cursor/skills" "Cursor (workspace)"
    ;;
  windsurf)
    install_to "$HOME/.windsurf/skills" "Windsurf (user)"
    ;;
  all)
    echo "📦 Installing to all detected agents..."
    [ -d "$HOME/.claude" ] || [ -x "$(command -v claude)" ] && install_to "$HOME/.claude/skills" "Claude Code"
    [ -d "$HOME/.codex" ] || [ -x "$(command -v codex)" ] && install_to "$HOME/.codex/skills" "Codex CLI"
    if command -v gemini >/dev/null 2>&1; then
      gemini skills link "$SKILLS_SRC" 2>/dev/null && echo "✅ Gemini CLI (via built-in)"
    fi
    echo ""
    echo "ℹ️  If your agent is not above, run: ./install.sh <agent-name>"
    echo "   Or copy skills/ manually to your agent's skills directory."
    ;;
  help|--help|-h)
    cat <<EOF
ai-switch installer

Usage:
  ./install.sh [agent] [--scope=user|workspace]

Agents:
  claude      Install to ~/.claude/skills (or ./.claude/skills with --scope=workspace)
  codex       Install to ~/.codex/skills
  gemini      Install via 'gemini skills link' or ~/.gemini/skills
  cursor      Install to ./.cursor/skills
  windsurf    Install to ~/.windsurf/skills
  all         Install to all detected agents (default)
  help        Show this help

Examples:
  ./install.sh claude
  ./install.sh codex --scope=workspace
  ./install.sh all

After installing, restart your AI agent so it picks up the new skills.
EOF
    exit 0
    ;;
  *)
    echo "❌ Unknown agent: $AGENT"
    echo "   Run './install.sh help' for options."
    exit 1
    ;;
esac

echo ""
echo "🔄 Restart your AI agent to load the new skills."
echo "📖 Usage: /ai-switch-stop (end session) | /ai-switch-start (begin session)"
