#!/usr/bin/env node
// Reproducible benchmark on SYNTHETIC data. It measures what an agent has to LOAD to resume — not how well any agent
// behaves. Token counts use the helper's documented estimator (class-based, approximate; NOT a real tokenizer).
//   1.x   : one growing PROGRESS.md, read whole.
//   2.0   : layered files read whole (L0 + L1 + CONSTRAINTS + DECISIONS + active task files), as the 2.0 skills prescribed.
//   2.1   : `ais context` (budgeted, deterministic bundle).
// "calls" = tool calls the skill prescribes for loading; it is a structural count, not a measured agent trace.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { estimateTokens as est } from '../skills/ai-switch/scripts/lib/util.mjs';

const S = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'ai-switch', 'scripts', 'ai-switch.mjs');
const ais = (cwd, ...a) => spawnSync(process.execPath, [S, ...a], { cwd, encoding: 'utf8' });
const read = (d, f) => { try { return fs.readFileSync(path.join(d, f), 'utf8'); } catch { return ''; } };
const EN = (i, k) => `Session ${i} ${k}: adjusted module ${i % 7} handler, renamed helper ${i}, updated tests for edge case ${i * 3}, and documented the trade-off against the alternative approach.`;
const VI = (i, k) => `Phiên ${i} ${k}: điều chỉnh mô-đun ${i % 7}, đổi tên hàm hỗ trợ ${i}, cập nhật kiểm thử cho trường hợp biên ${i * 3} và ghi lại sự đánh đổi so với phương án khác.`;

// scenario: { id, name, n sessions, lang, supersede (fraction of old decisions superseded), bigConstraints, lite }
const SCENARIOS = [
  { id: 'A', name: 'small project (10 sessions)', n: 10, sup: 0.8 },
  { id: 'B', name: 'medium project (40 sessions)', n: 40, sup: 0.8 },
  { id: 'C', name: 'large project (120 sessions)', n: 120, sup: 0.8 },
  { id: 'D', name: 'mostly superseded decisions (120)', n: 120, sup: 0.97 },
  { id: 'E', name: 'mostly active decisions (120)', n: 120, sup: 0.1 },
  { id: 'F', name: 'Vietnamese content (40)', n: 40, sup: 0.8, lang: VI },
  { id: 'G', name: 'Lite mode, long PROGRESS.md (40)', n: 40, lite: true },
  { id: 'H', name: '60 large user constraints (over budget)', n: 20, sup: 0.8, bigConstraints: 60 },
];

function build(sc) {
  const T = sc.lang || EN, n = sc.n;
  const d = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'eval-')), 'p');
  fs.mkdirSync(d, { recursive: true });
  spawnSync('git', ['init', '-q'], { cwd: d });
  const m = (f) => path.join(d, '.ai-switch', f);
  let v1 = '# Project Progress\n\n## Decisions & notes\n\n', log = '## Changelog\n\n', todo = '## Todo list\n\n';
  for (let i = 1; i <= n; i++) {
    const day = String(i % 28 + 1).padStart(2, '0');
    v1 += `- **2026-01-${day}** ${T(i, 'decision')}\n`; log += `| 2026-01-${day} | agent | ${T(i, 'summary')} |\n`; todo += `- [x] ${T(i, 'todo')}\n`;
  }
  const v1text = `${v1}\n${todo}\n${log}`;
  if (sc.lite) { // Lite: the single file IS the memory
    fs.writeFileSync(path.join(d, 'PROGRESS.md'), `# P\n\n## Current task\n${T(n, 'task')}\n\n## Constraints\n- User: keep behaviour unchanged\n\n## Next\n- finish task ${n}\n\n## Changelog\n${log}`);
    return { d, v1text, constraints: 1 };
  }
  ais(d, 'init', '--mode', 'advanced');
  let cons = '', dec = '';
  fs.mkdirSync(m('tasks'), { recursive: true });
  const nC = sc.bigConstraints || Math.floor(n / 6);
  for (let i = 1; i <= nC; i++) cons += `\n## C-${String(i).padStart(3, '0')} Requirement ${i}\n- source: user\n- status: active\nUser requirement ${i}: ${sc.bigConstraints ? T(i, 'must hold').repeat(3) : `keep behaviour ${i} unchanged.`}\n`;
  for (let i = 1; i <= n; i++) {
    const sup = i < n - 3 && (i * 0.6180339887 % 1) < sc.sup; // deterministic pseudo-random split
    dec += `\n## D-${String(i).padStart(3, '0')} Decision ${i}\n- source: agent\n- status: ${sup ? 'superseded' : 'active'}\n- scope: src/module${i % 7}\n- rationale: ${T(i, 'rationale')}\n`;
    fs.writeFileSync(m(`tasks/TASK-${String(i).padStart(3, '0')}.md`), `# TASK-${String(i).padStart(3, '0')}: Task ${i}\n- status: ${i < n - 1 ? 'verified' : 'partial'}\n\n## Objective\n${T(i, 'objective')}\n\n## Acceptance criteria\n- AC-1: ${T(i, 'criteria')}\n`);
  }
  fs.writeFileSync(m('DECISIONS.md'), read(d, '.ai-switch/DECISIONS.md') + dec);
  fs.writeFileSync(m('CONSTRAINTS.md'), read(d, '.ai-switch/CONSTRAINTS.md') + cons);
  fs.writeFileSync(m('STATE.md'), `# State\n\n## Objective\nShip feature set.\n\n## Active task\n- id: TASK-${String(n).padStart(3, '0')}\n\n## Next action\nFinish task ${n}.\n\n## Done\n${Array.from({ length: n }, (_, i) => `- ${T(i + 1, 'done')}`).join('\n')}\n`);
  return { d, v1text, constraints: nC };
}

const l2 = (d) => ['PROGRESS.md', '.ai-switch/STATE.md', '.ai-switch/CONSTRAINTS.md', '.ai-switch/DECISIONS.md'].reduce((s, f) => s + est(read(d, f)), 0);
const rows = [], failures = [];
for (const sc of SCENARIOS) {
  const { d, v1text, constraints } = build(sc);
  const activeTasks = () => (sc.lite || !fs.existsSync(path.join(d, '.ai-switch/tasks')) ? [] : fs.readdirSync(path.join(d, '.ai-switch/tasks')).filter((f) => !/status: (verified|cancelled)/.test(read(d, `.ai-switch/tasks/${f}`)))).map((f) => est(read(d, `.ai-switch/tasks/${f}`))).reduce((a, b) => a + b, 0); // 2.0 skills read only ACTIVE task files
  const tasks = activeTasks();
  const v20 = sc.lite ? est(read(d, 'PROGRESS.md')) : l2(d) + tasks;
  const ctx = (b) => { const t0 = process.hrtime.bigint(); const r = ais(d, 'context', '--budget', b, '--format', 'json'); const ms = Number(process.hrtime.bigint() - t0) / 1e6; return { j: JSON.parse(r.stdout), r, ms }; };
  const std = ctx('standard'), min = ctx('minimal'), std2 = ais(d, 'context', '--budget', 'standard', '--format', 'json').stdout;
  const kept = sc.lite ? (std.j.sections.constraints || []).length : std.j.sections.constraints.length;
  let lost = 0;
  if (!sc.lite) { const before = (read(d, '.ai-switch/CONSTRAINTS.md').match(/^## C-\d+/gm) || []).length + (read(d, '.ai-switch/DECISIONS.md').match(/^## D-\d+/gm) || []).length; ais(d, 'compact', '--apply'); const after = (read(d, '.ai-switch/CONSTRAINTS.md').match(/^## C-\d+/gm) || []).length + (read(d, '.ai-switch/DECISIONS.md').match(/^## D-\d+/gm) || []).length + (read(d, '.ai-switch/archive/DECISIONS.md').match(/^## D-\d+/gm) || []).length; lost = before - after; }
  const v20c = sc.lite ? v20 : l2(d) + activeTasks();
  rows.push({ id: sc.id, name: sc.name, v1: sc.lite ? v20 : est(v1text), v20, v20c, std: std.j.estimatedTokens, min: min.j.estimatedTokens, overflow: std.j.overflow, kept, constraints, ms: Math.round(std.ms), calls: sc.lite ? '1→1' : '1.x:1 · 2.0:≈6 · 2.1:1', det: std.r.stdout === std2 });
  if (kept !== constraints) failures.push(`${sc.id}: constraints retained ${kept}/${constraints}`);
  if (lost !== 0) failures.push(`${sc.id}: compaction lost ${lost} entries`);
  if (std.j.estimatedTokens > 6000 && !std.j.overflow) failures.push(`${sc.id}: standard context ${std.j.estimatedTokens} tokens without overflow flag`);
  if (std.r.stdout !== std2) failures.push(`${sc.id}: context output is not deterministic`);
}
const md = ['| id | scenario | 1.x full file | 2.0 layers (no compact) | 2.0 compacted | **2.1 standard** | 2.1 minimal | constraints kept | ms* |', '|---|---|---|---|---|---|---|---|---|',
  ...rows.map((r) => `| ${r.id} | ${r.name} | ${r.v1} | ${r.v20} | ${r.v20c} | **${r.std}**${r.overflow ? ' (overflow flagged)' : ''} | ${r.min} | ${r.kept}/${r.constraints} | ${r.ms} |`)].join('\n');
console.log(`Synthetic workloads; approximate token estimator (class-based, NOT a tokenizer); measures what must be loaded, not agent quality.\n(*) wall-clock of one \`ais context\` call on this machine; varies by hardware.\nTool calls to load (prescribed by the skills, not a measured trace): 1.x = 1 file read; 2.0 ≈ 6 (status + L0 + L1 + constraints + decisions + task); 2.1 = 1 (\`context\`).\n\n${md}\n\ndeterministic output: ${rows.every((r) => r.det)}`);
if (failures.length) { console.error('FAIL:\n  ' + failures.join('\n  ')); process.exit(1); }
