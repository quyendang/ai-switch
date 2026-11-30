#!/usr/bin/env node
// Cross-platform installer: copies the six ai-switch skills into an agent's skills folder.
// Strict argument parsing: options may appear anywhere; unknown options and missing values are errors.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'skills');
// [home-relative, workspace-relative]. Folder conventions follow each agent's published docs as researched for 2.1
// (see docs/COMPATIBILITY.md); `.agents/skills` is the cross-client convention from agentskills.io. Use --dest to override.
const TARGETS = {
  claude: ['.claude/skills', '.claude/skills'],
  agents: ['.agents/skills', '.agents/skills'],
  codex: ['.agents/skills', '.agents/skills'], // alias: Codex reads .agents/skills (it does not read .codex/skills)
  gemini: ['.gemini/skills', '.gemini/skills'],
  cursor: ['.cursor/skills', '.cursor/skills'],
  opencode: ['.config/opencode/skills', '.opencode/skills'],
  copilot: ['.copilot/skills', '.github/skills'],
};
const ALL = ['claude', 'agents', 'gemini']; // `all`: only agents whose config folder already exists (agents/ is the shared convention)
const HELP = `usage: node install.mjs <${Object.keys(TARGETS).join('|')}|all> [--workspace] [--dest DIR] [--dry-run]
  --workspace  install into the current project instead of your home folder
  --dest DIR   custom skills folder (overrides the target's default)
  --dry-run    show what would happen; change nothing
Only folders named ai-switch* are written. Re-running upgrades them in place.`;
const die = (m) => { process.stderr.write(`error: ${m}\n${HELP}\n`); process.exit(1); };

export function parse(argv) {
  const o = { targets: [], workspace: false, dryRun: false, dest: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--workspace') o.workspace = true;
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--help' || a === '-h' || a === 'help') o.help = true;
    else if (a === '--dest' || a.startsWith('--dest=')) {
      const v = a === '--dest' ? argv[++i] : a.slice(7);
      if (!v || v.startsWith('--')) die('--dest needs a directory');
      o.dest = path.resolve(v);
    } else if (a.startsWith('-')) die(`unknown option ${a}`);
    else o.targets.push(a);
  }
  return o;
}

const main = () => {
  const o = parse(process.argv.slice(2));
  if (o.help) return process.stdout.write(HELP + '\n');
  if (o.targets.length !== 1) die(o.targets.length ? 'give exactly one target' : 'missing target');
  const [target] = o.targets;
  if (target !== 'all' && !TARGETS[target]) die(`unknown target '${target}'`);
  const base = o.workspace ? process.cwd() : os.homedir();
  let dests;
  if (o.dest) dests = [o.dest];
  else dests = (target === 'all' ? ALL : [target]).map((t) => path.join(base, TARGETS[t][o.workspace ? 1 : 0])).filter((d, i) => {
    if (target !== 'all' || ALL[i] === 'agents') return true;
    if (fs.existsSync(path.dirname(d))) return true;
    process.stdout.write(`skip ${d} (agent folder not found)\n`); return false;
  });
  const skills = fs.readdirSync(SRC).filter((n) => n.startsWith('ai-switch') && fs.statSync(path.join(SRC, n)).isDirectory());
  if (!skills.includes('ai-switch')) die('package is incomplete: skills/ai-switch is missing');
  let failed = false;
  for (const dest of dests) {
    for (const s of skills) {
      const to = path.join(dest, s), had = fs.existsSync(to);
      if (o.dryRun) { process.stdout.write(`would ${had ? 'update' : 'install'} ${s} -> ${to}\n`); continue; }
      fs.mkdirSync(dest, { recursive: true });
      fs.rmSync(to, { recursive: true, force: true }); // our own folder only (name starts with ai-switch)
      fs.cpSync(path.join(SRC, s), to, { recursive: true });
    }
    if (o.dryRun) { process.stdout.write(`planned: ${dest}\n`); continue; }
    const problems = verify(dest, skills);
    if (problems.length) { failed = true; process.stderr.write(`install verification FAILED in ${dest}:\n  ${problems.join('\n  ')}\n`); }
    else process.stdout.write(`installed ${skills.length} skills and verified: ${dest}\n`);
  }
  if (failed) process.exit(1);
  if (!o.dryRun) process.stdout.write('Restart your agent so it rediscovers skills. The optional helper needs Node 18+.\n');
};

// Post-install check: every skill has SKILL.md whose `name` equals its folder, and the helper actually runs.
function verify(dest, skills) {
  const bad = [];
  for (const s of skills) {
    const f = path.join(dest, s, 'SKILL.md');
    if (!fs.existsSync(f)) { bad.push(`${s}: SKILL.md missing`); continue; }
    const name = /^name:\s*["']?([^\s"'\r\n]+)/m.exec(fs.readFileSync(f, 'utf8'))?.[1];
    if (name !== s) bad.push(`${s}: frontmatter name is '${name}'`);
  }
  const helper = path.join(dest, 'ai-switch', 'scripts', 'ai-switch.mjs');
  const r = spawnSync(process.execPath, [helper, 'version'], { encoding: 'utf8' });
  if (r.status !== 0) bad.push(`helper does not run: ${(r.stderr || r.error?.message || '').trim()}`);
  return bad;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
