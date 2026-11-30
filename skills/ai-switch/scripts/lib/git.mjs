// Git inspection, source fingerprints, and the safe checkpoint commit.
// This module never runs: push, reset --hard, clean, stash, checkout/switch, rebase, amend, or force anything.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { EXIT, Fail, MEM, exists, isMemoryPath, sha } from './util.mjs';
import { scanFile, judge, describe } from './security.mjs';

export function git(root, args, { allowFail = false, input } = {}) {
  const r = spawnSync('git', ['-c', 'core.quotepath=off', ...args], { cwd: root, encoding: 'utf8', input, maxBuffer: 256 * 1024 * 1024 });
  if (r.error) throw new Fail(EXIT.NO_ROOT, 'git is not available: ' + r.error.message);
  if (r.status !== 0) {
    if (allowFail) return null;
    throw new Fail(EXIT.NO_ROOT, `git ${args[0]} failed: ${(r.stderr || '').trim()}`);
  }
  return r.stdout;
}

export function findRoot(cwd) {
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' });
  if (r.status === 0 && r.stdout.trim()) return { root: path.resolve(r.stdout.trim()), git: true };
  let d = path.resolve(cwd);
  for (;;) {
    if (exists(path.join(d, MEM)) || exists(path.join(d, 'PROGRESS.md'))) return { root: d, git: false };
    const p = path.dirname(d);
    if (p === d) return null;
    d = p;
  }
}

const IN_PROGRESS = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'BISECT_LOG'];
export function gitState(ctx) {
  if (ctx.cache.state) return ctx.cache.state;
  const { root } = ctx;
  if (!ctx.git) return (ctx.cache.state = { isGit: false, head: null, branch: null, detached: false, entries: [], staged: [], unstaged: [], untracked: [], mergeState: null, worktree: { linked: false, id: null }, gitDir: null });
  const head = (git(root, ['rev-parse', '--verify', '-q', 'HEAD'], { allowFail: true }) || '').trim() || null;
  const branch = (git(root, ['symbolic-ref', '-q', '--short', 'HEAD'], { allowFail: true }) || '').trim() || null;
  const gitDir = fs.realpathSync(git(root, ['rev-parse', '--absolute-git-dir']).trim());
  const common = fs.realpathSync(path.resolve(root, git(root, ['rev-parse', '--git-common-dir']).trim()));
  const mergeState = IN_PROGRESS.find((f) => exists(path.join(gitDir, f))) || null;
  const raw = git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']).split('\0');
  const entries = [];
  for (let i = 0; i < raw.length; i++) {
    const e = raw[i];
    if (!e) continue;
    const X = e[0], Y = e[1];
    if (X === 'R' || X === 'C') i++; // next record is the original path
    entries.push({ X, Y, path: e.slice(3) });
  }
  return (ctx.cache.state = {
    isGit: true, head, branch, detached: !branch && !!head, entries, gitDir, mergeState,
    staged: entries.filter((e) => e.X !== ' ' && e.X !== '?').map((e) => e.path),
    unstaged: entries.filter((e) => e.Y !== ' ' && e.X !== '?').map((e) => e.path),
    untracked: entries.filter((e) => e.X === '?').map((e) => e.path),
    worktree: { linked: gitDir !== common, id: sha(gitDir, 8) },
  });
}

const inScope = (p, scope) => !scope || !scope.length || scope.some((s) => p === s || p.startsWith(s.endsWith('/') ? s : s + '/'));

// Content identity of the source tree (or of `scope` path prefixes), independent of HEAD and of memory files:
// clean tracked files contribute their git blob id; dirty/untracked files contribute the blob id git WOULD
// create (hash-object, so autocrlf/filters match). Committing identical content keeps the fingerprint unchanged.
export function srcFingerprint(ctx, scope = null) {
  const key = 'fp:' + JSON.stringify(scope);
  if (ctx.cache[key] !== undefined) return ctx.cache[key];
  if (!ctx.git) return (ctx.cache[key] = null);
  const st = gitState(ctx);
  const items = new Map();
  const ls = git(ctx.root, ['ls-files', '-s', '-z', '--', ...(scope && scope.length ? scope : ['.'])], { allowFail: true }) || '';
  for (const rec of ls.split('\0')) { if (!rec) continue; const tab = rec.indexOf('\t'); const p = rec.slice(tab + 1); if (!isMemoryPath(p) && inScope(p, scope)) items.set(p, rec.split(' ')[1]); }
  const dirty = st.entries.filter((e) => !isMemoryPath(e.path) && inScope(e.path, scope)).map((e) => e.path);
  const present = dirty.filter((p) => { try { return fs.lstatSync(path.join(ctx.root, p)).isFile(); } catch { return false; } });
  for (const p of dirty) if (!present.includes(p)) items.set(p, 'gone');
  if (present.length && present.length <= 5000) {
    const out = (git(ctx.root, ['hash-object', '--stdin-paths'], { input: present.join('\n') + '\n', allowFail: true }) || '').split('\n');
    present.forEach((p, i) => items.set(p, out[i] || 'unhashed'));
  } else for (const p of present) { const s = fs.statSync(path.join(ctx.root, p)); items.set(p, `s${s.size}:${s.mtimeMs}`); }
  const body = [...items.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([p, h]) => `${p}\t${h}`).join('\n');
  return (ctx.cache[key] = sha(body, 16));
}

// Is a checkpoint (meta) still current? null = current, otherwise a reason string.
export function checkpointDrift(ctx, meta) {
  if (!ctx.git) return 'unknown';
  const st = gitState(ctx);
  if (meta.fpv === 2) return srcFingerprint(ctx, null) === meta.fingerprint ? null : (st.head !== (meta.baseline ?? null) ? 'head-moved' : 'worktree-changed');
  // 2.0 checkpoints: dirty-content fingerprint + HEAD comparison (kept for backward compatibility)
  if (st.head !== (meta.baseline ?? null)) {
    if (!meta.baseline) return 'head-moved';
    if (git(ctx.root, ['cat-file', '-e', meta.baseline + '^{commit}'], { allowFail: true }) === null) return 'diverged';
    const names = git(ctx.root, ['diff', '--name-only', '-z', meta.baseline, st.head || 'HEAD'], { allowFail: true });
    if (names === null) return 'diverged';
    if (names.split('\0').filter(Boolean).some((n) => !isMemoryPath(n))) return 'head-moved';
  }
  const legacy = sha(st.entries.filter((e) => !isMemoryPath(e.path)).map((e) => `${e.path}\t${legacyFileSig(ctx.root, e.path)}`).sort().join('\n'), 16);
  return legacy === meta.fingerprint ? null : 'worktree-changed';
}
function legacyFileSig(root, rel) {
  try { const s = fs.statSync(path.join(root, rel)); if (s.isDirectory()) return 'dir'; if (s.size > 20 * 1024 * 1024) return `big:${s.size}:${s.mtimeMs}`; return crypto.createHash('sha1').update(fs.readFileSync(path.join(root, rel))).digest('hex'); } catch { return 'gone'; }
}

const lsStage = (root) => git(root, ['ls-files', '-s', '-z'], { allowFail: true }) || '';

// Safe checkpoint commit. Design: `git commit --only -- <files>` lets Git itself build a temporary index and
// leaves the user's real index (other staged files, partial staging) untouched, under Git's own locking.
// We refuse up front whenever a listed file already has ANY staged change (that is where preservation could
// not be guaranteed), and verify the index is byte-for-byte restored if the commit fails.
export function safeCommit(ctx, cfg, files, msg) {
  const { root } = ctx;
  if (!ctx.git) throw new Fail(EXIT.REFUSED, 'not a git repository');
  if (cfg.git === 'manual' || cfg.git === 'off') throw new Fail(EXIT.REFUSED, `git mode is '${cfg.git}': not committing. Enable with: config set git checkpoint|session (the user's decision)`);
  if (cfg.git === 'checkpoint') { const bad = files.filter((f) => !isMemoryPath(f)); if (bad.length) throw new Fail(EXIT.REFUSED, `git mode 'checkpoint' only commits memory files; not allowed: ${bad.join(', ')}`); }
  const st = gitState(ctx);
  if (st.mergeState) throw new Fail(EXIT.REFUSED, `git operation in progress (${st.mergeState}); finish or abort it yourself first`);
  if (st.detached) throw new Fail(EXIT.REFUSED, 'detached HEAD: refusing to commit (easy to lose); check out a branch yourself');
  if (exists(path.join(st.gitDir, 'index.lock'))) throw new Fail(EXIT.REFUSED, 'another Git process holds .git/index.lock', { class: 'recoverable', transient: true, suggest: ['wait a few seconds and retry the same command (at most twice)', 'if it persists, tell the user; never delete the lock yourself'] });
  const foreign = st.staged.filter((s) => !files.includes(s));
  if (foreign.length) throw new Fail(EXIT.REFUSED, `unrelated staged changes would be at risk: ${foreign.join(', ')}. Commit/unstage them yourself or ask the user.`);
  const already = files.filter((f) => st.staged.includes(f));
  if (already.length) throw new Fail(EXIT.REFUSED, `these files already have staged changes (possibly partial): ${already.join(', ')}. AI-Switch cannot guarantee preserving a partially staged file; unstage or commit them yourself.`);
  const tracked = new Set((git(root, ['ls-files', '-z', '--', ...files], { allowFail: true }) || '').split('\0').filter(Boolean)); // literal pathspecs (GIT_LITERAL_PATHSPECS), never globs
  const unknown = files.filter((f) => !tracked.has(f) && !exists(path.join(root, f)));
  if (unknown.length) throw new Fail(EXIT.REFUSED, `not an existing or tracked file (globs/pathspecs are not expanded): ${unknown.join(', ')}`, { class: 'recoverable', suggest: ['list exact repo-relative file paths after --', 'check them with: git status --short'] });
  const problems = [];
  const det = ctx.detected || [];
  for (const f of files) {
    if (det.includes('unity') && /(^|\/)(Library|Temp|Logs|obj|Builds?|UserSettings)\//.test(f)) problems.push(`generated Unity path: ${f}`);
    if (det.includes('unreal') && /(^|\/)(Binaries|Intermediate|Saved|DerivedDataCache)\//.test(f)) problems.push(`generated Unreal path: ${f}`);
    if (/(^|\/)node_modules\//.test(f)) problems.push(`node_modules: ${f}`);
    if (det.includes('unity') && /^Assets\/.+/.test(f) && !f.endsWith('.meta') && exists(path.join(root, f)) && !exists(path.join(root, f + '.meta'))) problems.push(`Unity asset without .meta: ${f}`);
  }
  if (problems.length) throw new Fail(EXIT.REFUSED, 'refusing to commit:\n  ' + problems.join('\n  '));
  // Scan the exact bytes that will be committed (working-tree content: --only commits it, nothing is staged beforehand).
  const results = files.map((f) => scanFile(root, f, { maxBytes: cfg.maxFileMB * 1048576, allow: cfg.scanAllow }));
  const { block, warn } = judge(results, cfg.security === 'strict');
  if (block.length) throw new Fail(block.some((b) => b.outcome === 'suspected-secret') ? EXIT.SECRETS : EXIT.REFUSED, `not committing (security=${cfg.security}):\n  ` + block.map(describe).join('\n  '));
  const present = files.filter((f) => { try { return fs.lstatSync(path.join(root, f)).isFile(); } catch { return false; } });
  const hashOut = present.length ? (git(root, ['hash-object', '--stdin-paths'], { input: present.join('\n') + '\n' }) || '').split('\n') : [];
  const planned = Object.fromEntries(present.map((f, i) => [f, hashOut[i]]));
  const before = lsStage(root);
  const added = present.filter((f) => !tracked.has(f)); // untracked: intent-to-add so --only can see them
  const restore = () => { if (added.length) spawnSync('git', ['reset', '-q', '--', ...added], { cwd: root }); };
  if (added.length) {
    const a = spawnSync('git', ['add', '-N', '--', ...added], { cwd: root, encoding: 'utf8' }); // never -f: ignored files stay ignored
    if (a.status !== 0) { restore(); throw new Fail(EXIT.REFUSED, `git could not track these paths (ignored or invalid?): ${(a.stderr || '').trim()}`); }
  }
  const c = spawnSync('git', ['commit', '--only', '-m', msg, '--', ...files], { cwd: root, encoding: 'utf8' }); // hooks run; no --no-verify
  if (c.status !== 0) {
    restore();
    const intact = lsStage(root) === before;
    throw new Fail(EXIT.REFUSED, `git commit failed; ${intact ? 'staging area verified unchanged' : 'WARNING: staging area differs from before — run `git status` and `git diff --cached` to inspect (nothing was discarded)'}: ${(c.stderr || c.stdout).trim()}`);
  }
  const drifted = present.filter((f) => (git(root, ['rev-parse', `HEAD:${f}`], { allowFail: true }) || '').trim() !== planned[f]);
  return { commit: git(root, ['rev-parse', '--short', 'HEAD']).trim(), files, warnings: [...warn.map((w) => `unscanned: ${describe(w)}`), ...drifted.map((f) => `${f} changed between scan and commit; committed content differs from what was scanned — review it`)] };
}
