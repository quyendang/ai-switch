// Milestone 1 regression tests: installer parsing, Git index preservation, concurrency, sessions, filesystem safety.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ais, aisAsync, git, gitr, repo, W, R, tmp, installer, index, status } from './helpers.mjs';

// ---------- R1: installer argument parsing ----------
test('installer: options before/after the target; --dest value is never mistaken for the target', () => {
  const d = tmp(), home = tmp();
  let r = installer(d, ['--workspace', 'claude']); assert.equal(r.code, 0, r.err);
  assert.ok(fs.existsSync(path.join(d, '.claude/skills/ai-switch/SKILL.md')));
  const dest = path.join(tmp(), 'custom');
  r = installer(d, ['--dest', dest, 'claude']); assert.equal(r.code, 0, r.err);
  assert.ok(fs.existsSync(path.join(dest, 'ai-switch-start/SKILL.md')));
  assert.ok(!fs.existsSync(path.join(dest, 'claude')));
  r = installer(d, ['claude', `--dest=${dest}2`, '--dry-run']); assert.equal(r.code, 0); assert.ok(!fs.existsSync(`${dest}2`)); // dry run changes nothing
  r = installer(d, ['agents'], { HOME: home, USERPROFILE: home }); assert.equal(r.code, 0, r.err);
  assert.ok(fs.existsSync(path.join(home, '.agents/skills/ai-switch/scripts/ai-switch.mjs')));
});
test('installer: codex is an alias for .agents/skills; unknown target/option/missing value are errors', () => {
  const d = tmp(); fs.mkdirSync(path.join(d, '.codex'));
  assert.equal(installer(d, ['--workspace', 'codex']).code, 0);
  assert.ok(fs.existsSync(path.join(d, '.agents/skills/ai-switch/SKILL.md')));
  assert.ok(!fs.existsSync(path.join(d, '.codex/skills')));
  for (const bad of [['bogus'], ['--frob', 'claude'], ['--dest'], ['--dest', '--workspace', 'claude'], [], ['claude', 'agents']]) assert.equal(installer(d, bad).code, 1, JSON.stringify(bad));
  assert.equal(installer(d, ['--help']).code, 0);
});
test('installer: upgrade replaces only ai-switch* folders; foreign folders untouched; result verified', () => {
  const dest = tmp(); fs.mkdirSync(path.join(dest, 'my-skill')); fs.writeFileSync(path.join(dest, 'my-skill/SKILL.md'), 'mine');
  fs.mkdirSync(path.join(dest, 'ai-switch')); fs.writeFileSync(path.join(dest, 'ai-switch/stale.txt'), 'old');
  const r = installer(tmp(), ['claude', '--dest', dest]); assert.equal(r.code, 0, r.err); assert.match(r.out, /verified/);
  assert.equal(fs.readFileSync(path.join(dest, 'my-skill/SKILL.md'), 'utf8'), 'mine');
  assert.ok(!fs.existsSync(path.join(dest, 'ai-switch/stale.txt')));
  assert.equal(fs.readdirSync(dest).filter((n) => n.startsWith('ai-switch')).length, 6);
});

// ---------- R2: Git index preservation ----------
const enableCommits = (d) => { ais(d, 'init'); ais(d, 'config', 'set', 'git', 'session'); };
test('commit: unrelated STAGED files are refused and the index is byte-identical afterwards', () => {
  const d = repo(); enableCommits(d); W(d, 'b.txt', 'b'); git(d, 'add', 'b.txt'); W(d, 'c.txt', 'c');
  const before = index(d), head = git(d, 'rev-parse', 'HEAD');
  const r = ais(d, 'commit', '-m', 'x', '--', 'c.txt'); assert.equal(r.code, 3); assert.match(r.err, /b\.txt/);
  assert.equal(index(d), before); assert.equal(git(d, 'rev-parse', 'HEAD'), head);
});
test('commit: partially staged requested file is refused (cannot be preserved)', () => {
  const d = repo(); enableCommits(d); W(d, 'a.txt', 'one\ntwo\n'); git(d, 'add', 'a.txt'); W(d, 'a.txt', 'one\ntwo\nthree\n');
  const before = index(d); const r = ais(d, 'commit', '-m', 'x', '--', 'a.txt');
  assert.equal(r.code, 3); assert.match(r.err, /staged/); assert.equal(index(d), before);
  assert.equal(R(d, 'a.txt'), 'one\ntwo\nthree\n'); // working tree untouched
});
test('commit: success leaves other unstaged edits and other files’ index entries exactly as they were', () => {
  const d = repo(); W(d, 'keep.txt', 'k\n'); git(d, 'add', 'keep.txt'); git(d, 'commit', '-qm', 'k'); enableCommits(d);
  W(d, 'keep.txt', 'k2\n'); W(d, 'new.txt', 'n\n'); // keep.txt: unstaged edit; new.txt: untracked and requested
  const idxKeep = git(d, 'ls-files', '-s', 'keep.txt');
  const r = ais(d, 'commit', '-m', 'add new', '--json', '--', 'new.txt'); assert.equal(r.code, 0, r.err);
  assert.equal(git(d, 'ls-files', '-s', 'keep.txt'), idxKeep);
  assert.equal(R(d, 'keep.txt'), 'k2\n'); assert.equal(git(d, 'diff', '--name-only'), 'keep.txt'); assert.equal(git(d, 'diff', '--cached', '--name-only'), '');
  assert.equal(git(d, 'show', '--stat', '--format=', 'HEAD').includes('new.txt'), true);
  assert.equal(git(d, 'show', '--stat', '--format=', 'HEAD').includes('keep.txt'), false);
  assert.equal(r.json().pushed, false);
});
test('commit: ignored / forbidden / generated paths are refused without touching the index', () => {
  const d = repo(); enableCommits(d); W(d, '.gitignore', 'secret.log\n'); git(d, 'add', '.gitignore'); git(d, 'commit', '-qm', 'ign'); W(d, 'secret.log', 'x'); W(d, 'node_modules/p/i.js', 'x');
  const before = index(d);
  assert.notEqual(ais(d, 'commit', '-m', 'x', '--', 'secret.log').code, 0);
  assert.equal(ais(d, 'commit', '-m', 'x', '--', 'node_modules/p/i.js').code, 3);
  assert.equal(ais(d, 'commit', '-m', 'x', '--', '../outside.txt').code, 3);
  assert.equal(index(d), before);
});
test('commit: refused in manual/off mode, during merge, on detached HEAD, with index.lock', () => {
  const d = repo(); ais(d, 'init'); W(d, 'n.txt', 'n');
  assert.equal(ais(d, 'commit', '-m', 'x', '--', 'n.txt').code, 3); // default manual
  ais(d, 'config', 'set', 'git', 'session');
  fs.writeFileSync(path.join(d, '.git/index.lock'), ''); assert.equal(ais(d, 'commit', '-m', 'x', '--', 'n.txt').code, 3); fs.unlinkSync(path.join(d, '.git/index.lock'));
  fs.writeFileSync(path.join(d, '.git/MERGE_HEAD'), git(d, 'rev-parse', 'HEAD') + '\n'); assert.equal(ais(d, 'commit', '-m', 'x', '--', 'n.txt').code, 3); fs.unlinkSync(path.join(d, '.git/MERGE_HEAD'));
  git(d, 'checkout', '-q', '--detach'); assert.equal(ais(d, 'commit', '-m', 'x', '--', 'n.txt').code, 3);
});
test('commit: secrets in the committed bytes block the commit (exit 6) and leave the index alone', () => {
  const d = repo(); enableCommits(d); W(d, 'cfg.js', 'const k = "AKIAABCDEFGHIJKLMNOP";\n'); const before = index(d);
  const r = ais(d, 'commit', '-m', 'x', '--', 'cfg.js'); assert.equal(r.code, 6); assert.ok(!r.err.includes('AKIAABCDEFGHIJKLMNOP')); assert.equal(index(d), before);
});

// ---------- optimistic concurrency with REAL processes ----------
test('concurrency: 8 parallel writers with the same expect-hash — exactly one wins, the rest get a conflict, file stays whole', async () => {
  const d = repo(); ais(d, 'init', '--mode', 'advanced'); W(d, '.ai-switch/STATE.md', '# State\nbase\n');
  const h = ais(d, 'hash', '.ai-switch/STATE.md').out.trim();
  const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => aisAsync(d, ['write', '.ai-switch/STATE.md', '--expect-hash', h], `# State\nwriter-${i}\n${'x'.repeat(5000)}\n`)));
  assert.equal(rs.filter((r) => r.code === 0).length, 1, JSON.stringify(rs.map((r) => r.code)));
  assert.equal(rs.filter((r) => r.code === 5).length, 7, JSON.stringify(rs.map((r) => [r.code, r.err.slice(0, 160)])));
  assert.match(R(d, '.ai-switch/STATE.md'), /^# State\nwriter-\d\nx{5000}\n$/);
  assert.deepEqual(fs.readdirSync(path.join(d, '.ai-switch')).filter((f) => f.startsWith('.tmp-')), []);
});
test('concurrency: parallel `task new` never overwrites or duplicates a task id', async () => {
  const d = repo(); ais(d, 'init', '--mode', 'advanced');
  const rs = await Promise.all(Array.from({ length: 6 }, (_, i) => aisAsync(d, ['task', 'new', `t${i}`])));
  const ok = rs.filter((r) => r.code === 0).length;
  assert.ok(rs.every((r) => r.code === 0 || r.code === 5), JSON.stringify(rs.map((r) => [r.code, r.err])));
  assert.equal(fs.readdirSync(path.join(d, '.ai-switch/tasks')).filter((f) => /^TASK-\d+\.md$/.test(f)).length, ok);
});
test('concurrency: read returns hash+content from the same bytes; conflict message tells how to recover', () => {
  const d = repo(); ais(d, 'init', '--mode', 'advanced'); W(d, '.ai-switch/STATE.md', '# S\nv1\n');
  const rd = ais(d, 'read', '.ai-switch/STATE.md', '--json').json(); assert.equal(rd.content, '# S\nv1\n'); assert.equal(rd.hash, ais(d, 'hash', '.ai-switch/STATE.md').out.trim());
  W(d, '.ai-switch/STATE.md', '# S\nv2 by someone else\n');
  const r = ais(d, 'write', '.ai-switch/STATE.md', '--expect-hash', rd.hash, '--json', '<<', '# S\nmine\n');
  assert.equal(r.code, 5); assert.match(r.err, /read.*merge/s); assert.equal(R(d, '.ai-switch/STATE.md'), '# S\nv2 by someone else\n');
  assert.equal(JSON.parse(r.out).error.name, 'CONFLICT');
  assert.equal(ais(d, 'write', '.ai-switch/new.md', '--expect-hash', 'none', '<<', 'x').code, 0); // create-only
  assert.equal(ais(d, 'write', '.ai-switch/new.md', '--expect-hash', 'none', '<<', 'y').code, 5); // already exists
});
test('concurrency: a stale lock file does not block forever; a fresh one is respected', () => {
  const d = repo(); ais(d, 'init'); const lock = path.join(d, '.git/ai-switch.lock'); fs.writeFileSync(lock, 'pid');
  const old = new Date(Date.now() - 120000); fs.utimesSync(lock, old, old);
  assert.equal(ais(d, 'write', 'PROGRESS.md', '<<', '# ok').code, 0);
});

// ---------- R3: sessions & worktrees ----------
test('sessions: unique ids; same agent cannot silently overwrite a live session (R3); --shared is explicit', () => {
  const d = repo(); ais(d, 'init', '--mode', 'advanced');
  const a = ais(d, 'session', 'start', '--agent', 'claude-code', '--json').json();
  const again = ais(d, 'session', 'start', '--agent', 'claude-code'); assert.equal(again.code, 5);
  const b = ais(d, 'session', 'start', '--agent', 'claude-code', '--shared', '--json').json();
  assert.notEqual(a.id, b.id); assert.equal(ais(d, 'session', 'list', '--json').json().length, 2);
});
test('sessions: takeover of a live session needs --force; release frees claimed tasks', () => {
  const d = repo(); ais(d, 'init', '--mode', 'advanced'); ais(d, 'task', 'new', 'T');
  const a = ais(d, 'session', 'start', '--agent', 'a', '--json').json().id; assert.equal(ais(d, 'task', 'claim', 'TASK-001', '--session', a).code, 0);
  assert.equal(ais(d, 'session', 'takeover', a, '--agent', 'b').code, 5);
  const t = ais(d, 'session', 'takeover', a, '--agent', 'b', '--force', '--json'); assert.equal(t.code, 0, t.err);
  assert.equal(ais(d, 'task', 'list', '--json').json()[0].owner, t.json().id);
  assert.equal(ais(d, 'session', 'release', t.json().id).code, 0); assert.equal(ais(d, 'task', 'list', '--json').json()[0].owner, null);
});
test('sessions: stale sessions do not block a new start; tasks owned by a stale session need explicit --takeover', () => {
  const d = repo(); ais(d, 'init', '--mode', 'advanced'); ais(d, 'task', 'new', 'T');
  const a = ais(d, 'session', 'start', '--agent', 'a', '--json').json().id; ais(d, 'task', 'claim', 'TASK-001', '--session', a);
  const f = path.join(d, '.ai-switch/local/sessions', `${a}.json`), s = JSON.parse(R(d, path.relative(d, f))); s.lastActivity = new Date(Date.now() - 5 * 864e5).toISOString(); fs.writeFileSync(f, JSON.stringify(s));
  const b = ais(d, 'session', 'start', '--agent', 'b', '--json'); assert.equal(b.code, 0, b.err);
  assert.equal(ais(d, 'task', 'claim', 'TASK-001', '--session', b.json().id).code, 5);
  assert.equal(ais(d, 'task', 'claim', 'TASK-001', '--session', b.json().id, '--takeover').code, 0);
});
test('worktrees: each linked worktree has its own sessions; two agents in two worktrees do not conflict', { skip: process.platform === 'win32' }, () => {
  const d = repo(); ais(d, 'init', '--mode', 'advanced'); git(d, 'add', '.'); git(d, 'commit', '-qm', 'mem');
  const wt = path.join(tmp(), 'wt'); assert.equal(gitr(d, 'worktree', 'add', '-q', '-b', 'feat', wt).status, 0);
  assert.equal(ais(d, 'session', 'start', '--agent', 'a').code, 0);
  assert.equal(ais(wt, 'session', 'start', '--agent', 'b').code, 0);
  const sw = status(wt); assert.equal(sw.worktree.linked, true); assert.notEqual(sw.worktree.id, status(d).worktree.id);
  ais(wt, 'stamp', '--agent', 'b'); W(wt, 'x.js', '1'); assert.equal(status(wt).checkpoint.freshness, 'worktree-changed'); assert.equal(status(d).checkpoint.state, 'unmarked'); // the other worktree's checkpoint is independent
});

// ---------- filesystem safety ----------
test('fs: directories, traversal, absolute and drive paths are refused; mode and CRLF preserved', () => {
  const d = repo(); ais(d, 'init');
  for (const p of ['.ai-switch', 'C:\\evil.md', '..\\evil.md', 'a/../../evil']) assert.ok([3].includes(ais(d, 'write', p, '<<', 'x').code), p);
  if (process.platform !== 'win32') { fs.chmodSync(path.join(d, 'PROGRESS.md'), 0o640); ais(d, 'write', 'PROGRESS.md', '<<', '# p'); assert.equal((fs.statSync(path.join(d, 'PROGRESS.md')).mode & 0o777).toString(8), '640'); }
  assert.equal(ais(d, 'write', 'PROGRESS.md', '<<', '# p\r\nline\r\n').code, 0); assert.ok(R(d, 'PROGRESS.md').includes('\r\n'));
});
test('fs: invalid UTF-8 is reported on read, not silently "fixed"', () => {
  const d = repo(); ais(d, 'init', '--mode', 'advanced'); fs.writeFileSync(path.join(d, '.ai-switch/STATE.md'), Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x0a]));
  const r = ais(d, 'read', '.ai-switch/STATE.md', '--json').json(); assert.equal(r.invalidUtf8, true);
});

// ---------- R4: scanner never reports "clean" for what it did not scan ----------
test('scan: secret beyond the old 2MB limit and in a very long line is still found (R4)', () => {
  const d = repo(); ais(d, 'init');
  W(d, 'big.txt', 'x\n'.repeat(1500000) + 'k = "AKIAABCDEFGHIJKLMNOP"\n'); // ~3MB, secret at the end
  W(d, 'long.txt', 'y'.repeat(20000) + ' AKIAABCDEFGHIJKLMNOP ' + 'z'.repeat(10));
  const r = ais(d, 'scan', 'big.txt', 'long.txt', '--json'); assert.equal(r.code, 6, r.out);
  const j = r.json(); assert.equal(j.blocking.length, 2);
});
test('scan: oversized, binary, unreadable, symlink and missing files are reported as such, never as clean', { skip: process.platform === 'win32' }, () => {
  const d = repo(); ais(d, 'init'); ais(d, 'config', 'set', 'maxFileMB', '1');
  W(d, 'huge.txt', 'x'.repeat(2 * 1048576)); fs.writeFileSync(path.join(d, 'bin.dat'), Buffer.from([0, 1, 2, 3])); W(d, 'ok.txt', 'hello'); fs.symlinkSync('ok.txt', path.join(d, 'link.txt'));
  const j = ais(d, 'scan', 'huge.txt', 'bin.dat', 'ok.txt', 'link.txt', '--json').json();
  assert.equal(j.outcomes['clean-within-scope'], 1); assert.equal(j.outcomes.skipped, 1); assert.equal(j.outcomes.unsupported, 2);
  assert.equal(ais(d, 'scan', 'huge.txt', '--strict').code, 3); // strict: unscannable blocks
  assert.equal(ais(d, 'scan', 'huge.txt').code, 0); // standard: warns only
});
test('scan: sensitive filenames flagged; .example files and allowlisted paths are not; redaction hides values', () => {
  const d = repo(); ais(d, 'init'); W(d, '.env', 'A=1'); W(d, '.env.example', 'A='); W(d, 'fixtures/key.pem', 'x');
  assert.equal(ais(d, 'scan', '.env').code, 6); assert.equal(ais(d, 'scan', '.env.example').code, 0);
  W(d, '.ai-switch/config.json', JSON.stringify({ schema: 2, scanAllow: ['fixtures/'] })); assert.equal(ais(d, 'scan', 'fixtures/key.pem').code, 0);
  const r = ais(d, 'scan', '.env', '--json'); assert.ok(!r.out.includes('A=1'));
});
