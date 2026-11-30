#!/usr/bin/env node
// Cross-platform installer: copies the six ai-switch skills into an agent's skills folder.
// Usage: node install.mjs <claude|codex|gemini|agents|all> [--workspace] [--dest DIR] [--dry-run]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const src = path.join(path.dirname(fileURLToPath(import.meta.url)), 'skills');
const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const target = args.find((a) => !a.startsWith('--') && a !== args[args.indexOf('--dest') + 1]) || 'help';
const base = flag('--workspace') ? process.cwd() : os.homedir();
// Folder conventions: claude/codex/gemini per each CLI's docs; `.agents/skills` is the cross-client convention
// from agentskills.io. Other agents: use --dest with the folder your agent documents.
const DIRS = { claude: '.claude/skills', codex: '.codex/skills', gemini: '.gemini/skills', agents: '.agents/skills' };
if (target === 'help' || (!DIRS[target] && target !== 'all' && !flag('--dest'))) {
  console.log('usage: node install.mjs <claude|codex|gemini|agents|all> [--workspace] [--dest DIR] [--dry-run]\n  --workspace  install into ./<agent dir> instead of your home folder\n  --dest DIR   custom skills folder (for agents not listed)');
  process.exit(target === 'help' ? 0 : 1);
}
const dests = flag('--dest') ? [path.resolve(args[args.indexOf('--dest') + 1])] : (target === 'all' ? ['claude', 'codex', 'gemini'] : [target]).map((t) => path.join(base, DIRS[t]));
for (const dest of dests) {
  if (target === 'all' && !fs.existsSync(path.dirname(dest)) ) { console.log(`skip ${dest} (agent folder not found)`); continue; }
  for (const skill of fs.readdirSync(src)) {
    if (flag('--dry-run')) { console.log(`would copy ${skill} -> ${path.join(dest, skill)}`); continue; }
    fs.mkdirSync(dest, { recursive: true });
    fs.cpSync(path.join(src, skill), path.join(dest, skill), { recursive: true, force: true }); // only ai-switch* folders are touched
  }
  console.log(`${flag('--dry-run') ? 'planned' : 'installed'}: ${dest}`);
}
console.log('Restart your agent so it rediscovers skills. Optional helper needs Node 18+ (already running this).');
