#!/usr/bin/env node
// Validates skills/*/SKILL.md against the Agent Skills spec (agentskills.io/specification):
// required name/description, name == directory, allowed fields only, size limits, relative links resolve.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills');
const ALLOWED = new Set(['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools']);
const pkgVersion = JSON.parse(fs.readFileSync(path.join(root, '..', 'package.json'), 'utf8')).version;
let errors = 0;
const err = (d, m) => { errors++; console.error(`✗ ${d}: ${m}`); };
for (const d of fs.readdirSync(root).sort()) {
  const f = path.join(root, d, 'SKILL.md');
  if (!fs.existsSync(f)) continue;
  const t = fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n'); // Windows checkouts may use CRLF
  const m = /^---\n([\s\S]*?)\n---\n/.exec(t);
  if (!m) { err(d, 'missing YAML frontmatter'); continue; }
  const fm = {}; let cur = null;
  for (const line of m[1].split('\n')) {
    const top = /^([A-Za-z-]+):\s*(.*)$/.exec(line);
    if (top) { cur = top[1]; fm[cur] = top[2] === '' ? {} : top[2].replace(/^"(.*)"$/, '$1'); }
    else if (/^\s+\S/.test(line) && cur && typeof fm[cur] === 'object') { const kv = /^\s+([\w-]+):\s*"?(.*?)"?$/.exec(line); if (kv) fm[cur][kv[1]] = kv[2]; else err(d, `bad nested line: ${line}`); }
    else err(d, `cannot parse frontmatter line: ${line}`);
  }
  for (const k of Object.keys(fm)) if (!ALLOWED.has(k)) err(d, `unsupported frontmatter field '${k}'`);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(fm.name || '') || fm.name.length > 64) err(d, `invalid name '${fm.name}'`);
  if (fm.name !== d) err(d, `name '${fm.name}' must match directory`);
  if (!fm.description || fm.description.length > 1024) err(d, `description missing or > 1024 chars (${(fm.description || '').length})`);
  if (fm.compatibility && fm.compatibility.length > 500) err(d, 'compatibility > 500 chars');
  if (fm.metadata && Object.values(fm.metadata).some((v) => typeof v !== 'string')) err(d, 'metadata values must be strings');
  if (fm.metadata && fm.metadata.version !== pkgVersion) err(d, `metadata.version '${fm.metadata.version}' != package.json ${pkgVersion}`);
  if (t.split('\n').length > 500) err(d, 'SKILL.md over 500 lines');
  for (const [, link] of t.matchAll(/\]\(((?!https?:|#)[^)\s]+)\)/g)) if (!fs.existsSync(path.join(root, d, link))) err(d, `broken relative link: ${link}`);
  if (!errors) console.log(`✓ ${d} (${t.split('\n').length} lines, description ${fm.description.length} chars)`);
}
process.exit(errors ? 1 : 0);
