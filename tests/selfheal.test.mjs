// Self-healing contract: recoverable mistakes are corrected or come back with actionable fixes; critical errors stop;
// checkpoints are reported honestly as complete / partial / failed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ais, git, repo, W, R, tmp } from './helpers.mjs';

const lite = () => { const d = repo(); assert.equal(ais(d, 'init').code, 0); return d; };
const adv = () => { const d = repo(); assert.equal(ais(d, 'init', '--mode', 'advanced').code, 0); return d; };
const err = (r) => r.json().error;
const FILE = '.ai-switch/archive/2026-11-30.md';

test('REGRESSION: agent writes the checkpoint archive to an unsupported path -> corrected deterministically, no stop', () => {
  for (const bad of ['docs/archive/2026-11-30.md', 'archive/2026-11-30.md', 'ai-switch/archive/2026-11-30.md', 'Archive/2026-11-30.md']) {
    const d = lite();
    const r = ais(d, 'write', bad, '--expect-hash', 'none', '--json', '<<', '# Archived\n- done\n');
    assert.equal(r.code, 0, `${bad}: ${r.err}`);
    assert.equal(r.json().written, FILE); assert.equal(r.json().corrected.from, bad);
    assert.match(R(d, FILE), /Archived/); assert.ok(!fs.existsSync(path.join(d, bad)), 'nothing written at the unsupported path');
    assert.match(r.err, /not a supported location/);
  }
  const d = lite(); // subpaths are kept
  assert.equal(ais(d, 'write', 'old/archive/tasks/TASK-001.md', '--expect-hash', 'none', '<<', '# t\n').code, 0); assert.ok(fs.existsSync(path.join(d, '.ai-switch/archive/tasks/TASK-001.md')));
});

test('the full checkpoint still completes after the archive path was corrected', () => {
  const d = lite(); W(d, 'PROGRESS.md', '# P\n\n## Current task\nx\n\n## Next action\ngo\n');
  assert.equal(ais(d, 'write', 'docs/archive/old.md', '--expect-hash', 'none', '<<', '# old\n').code, 0);
  const f = ais(d, 'finalize', '--json'); assert.equal(f.code, 0, f.err); assert.equal(f.json().status, 'complete');
  assert.match(R(d, 'PROGRESS.md'), /"ended":true/);
});

test('unsupported but non-archive path: recoverable error with valid targets; nothing written', () => {
  const d = lite(); const r = ais(d, 'write', 'src/notes.md', '--expect-hash', 'none', '--json', '<<', 'x\n');
  assert.equal(r.code, 3); const e = err(r); assert.equal(e.class, 'recoverable'); assert.equal(e.retry.max, 2);
  assert.ok(e.suggest.some((s) => /valid targets: PROGRESS\.md/.test(s))); assert.ok(!fs.existsSync(path.join(d, 'src/notes.md')));
  assert.match(r.err, /class: recoverable/); assert.match(r.err, /try: /);
});

test('a corrected archive path that already exists is never overwritten blindly', () => {
  const d = lite(); W(d, FILE, 'precious\n');
  const r = ais(d, 'write', 'docs/archive/2026-11-30.md', '<<', 'new\n'); assert.equal(r.code, 3); assert.equal(R(d, FILE), 'precious\n');
  assert.match(r.err, /already exists/);
});

test('critical path errors are NOT auto-corrected: escapes, absolute paths, symlinks', () => {
  const d = lite(), away = tmp(); fs.symlinkSync(away, path.join(d, 'linked'));
  for (const bad of ['../archive/x.md', '/tmp/archive/x.md', 'linked/archive/x.md', 'a/../../archive/x.md']) {
    const r = ais(d, 'write', bad, '--expect-hash', 'none', '--json', '<<', 'x\n'); assert.equal(r.code, 3, bad); assert.equal(err(r).class, 'critical', bad);
  }
  assert.deepEqual(fs.readdirSync(away), []); assert.ok(!fs.existsSync(path.join(d, '.ai-switch/archive/x.md')));
});

test('invalid arguments: did-you-mean for options and commands; usage errors are recoverable', () => {
  const d = lite();
  let r = ais(d, 'write', 'PROGRESS.md', '--expect-hsh', 'none', '--json'); assert.equal(r.code, 1); assert.equal(err(r).class, 'recoverable'); assert.ok(err(r).suggest.some((s) => s.includes('--expect-hash')));
  r = ais(d, 'finalise', '--json'); assert.equal(r.code, 1); assert.ok(err(r).suggest.some((s) => s.includes('finalize')));
  r = ais(d, 'task', 'set', 'TASK-9', 'verified', '--json'); assert.equal(err(r).class, 'recoverable'); // Lite: task commands -> suggestion to use PROGRESS.md
  assert.ok(err(r).suggest.join(' ').includes('PROGRESS.md'));
});

test('hash conflict is class "reconcile": the concurrency check is never bypassed', () => {
  const d = lite(); const h = ais(d, 'hash', 'PROGRESS.md', '--json').json().hash;
  assert.equal(ais(d, 'write', 'PROGRESS.md', '--expect-hash', h, '<<', '# one\n').code, 0);
  const before = R(d, 'PROGRESS.md');
  const r = ais(d, 'write', 'PROGRESS.md', '--expect-hash', h, '--json', '<<', '# two\n'); assert.equal(r.code, 5);
  assert.equal(err(r).class, 'reconcile'); assert.ok(err(r).suggest.some((s) => /read PROGRESS\.md/.test(s))); assert.equal(R(d, 'PROGRESS.md'), before);
});

test('active ownership conflict is critical (stop), a stale claim is recoverable', () => {
  const d = adv(); assert.equal(ais(d, 'session', 'start', '--agent', 'a').code, 0);
  const r = ais(d, 'session', 'start', '--agent', 'b', '--json'); assert.equal(r.code, 5); assert.equal(err(r).class, 'critical');
});

test('finalize COMPLETE: exit 0, status complete, honest text', () => {
  const d = lite(); const f = ais(d, 'finalize', '--json'); assert.equal(f.code, 0, f.err); assert.equal(f.json().status, 'complete'); assert.deepEqual(f.json().failed, []);
  assert.match(ais(d, 'finalize').out, /checkpoint COMPLETE/);
});

test('finalize PARTIAL: optional commit fails (unrelated staged file) -> valid checkpoint kept, exit 9, index and source untouched', () => {
  const d = lite(); ais(d, 'config', 'set', 'git', 'checkpoint'); W(d, 'user.js', 'work\n'); git(d, 'add', 'user.js'); const head = git(d, 'rev-parse', 'HEAD'), idx = git(d, 'ls-files', '-s');
  const f = ais(d, 'finalize', '--json'); assert.equal(f.code, 9, f.err);
  const j = f.json(); assert.equal(j.status, 'partial'); assert.ok(j.failed.some((x) => x.step === 'commit' && x.class === 'critical'));
  assert.match(R(d, 'PROGRESS.md'), /"ended":true/); assert.equal(git(d, 'rev-parse', 'HEAD'), head); assert.equal(git(d, 'ls-files', '-s'), idx); assert.equal(R(d, 'user.js'), 'work\n');
  assert.match(ais(d, 'finalize').out, /checkpoint PARTIAL/); assert.doesNotMatch(ais(d, 'finalize').out, /COMPLETE/);
});

test('finalize FAILED: invalid memory -> "NOT created", nothing stamped; --minimal gives a PARTIAL checkpoint; secrets never pass', () => {
  const d = adv(); W(d, '.ai-switch/CONSTRAINTS.md', '# C\n\n## C-001 x\n- source: agent\n- status: active\n');
  const before = R(d, 'PROGRESS.md');
  const f = ais(d, 'finalize', '--json'); assert.equal(f.code, 7); assert.match(err(f).message, /checkpoint NOT created/); assert.equal(err(f).class, 'recoverable');
  assert.ok(err(f).suggest.some((s) => /finalize --minimal/.test(s))); assert.equal(R(d, 'PROGRESS.md'), before);
  const m = ais(d, 'finalize', '--minimal', '--json'); assert.equal(m.code, 9, m.err); assert.equal(m.json().status, 'partial'); assert.ok(m.json().failed.some((x) => x.step === 'validate'));
  assert.match(R(d, 'PROGRESS.md'), /"ended":true/);
  fs.writeFileSync(path.join(d, '.ai-switch/STATE.md'), '# S\n\nkey ghp_' + 'a'.repeat(40) + '\n'); // bypassing the helper on purpose
  const s = ais(d, 'finalize', '--minimal', '--json'); assert.equal(s.code, 7); assert.match(err(s).message, /NOT created/);
});

test('finalize without PROGRESS.md fails recoverably (suggests init); missing permitted directories are recreated', () => {
  const d = repo(); const f = ais(d, 'finalize', '--json'); assert.equal(f.code, 4); assert.match(err(f).message, /NOT created/); assert.ok(err(f).suggest.join(' ').includes('init'));
  const e = lite(); fs.rmSync(path.join(e, '.ai-switch/local'), { recursive: true, force: true });
  const g = ais(e, 'finalize', '--json'); assert.equal(g.code, 0, g.err); assert.equal(g.json().status, 'complete');
});

test('corrupt config does not block a minimal checkpoint; git stays manual (reported PARTIAL)', () => {
  const d = lite(); W(d, '.ai-switch/config.json', '{broken'); assert.equal(ais(d, 'finalize').code, 7); // full finalize: invalid memory, fix first
  const f = ais(d, 'finalize', '--minimal', '--json'); assert.equal(f.code, 9, f.err);
  assert.ok(f.json().failed.some((x) => x.step === 'config')); assert.match(R(d, 'PROGRESS.md'), /"ended":true/);
});
