// Path validation, versioned reads, locked atomic writes. Atomic = per file (temp + fsync + rename);
// multi-file updates are NOT transactions (see migration journal / archive-first ordering).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EXIT, Fail, MEM, exists, isMemoryPath, norm, recoverable, sleep } from './util.mjs';
import { spawnSync } from 'node:child_process';
import { scanText } from './security.mjs';

const hashBuf = (b) => crypto.createHash('sha256').update(b).digest('hex');

export function assertSafeRel(root, rel) {
  if (!rel || /[\0\r\n]/.test(rel) || path.isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) throw new Fail(EXIT.REFUSED, `refusing path: ${rel}`);
  const n = norm(path.normalize(rel));
  if (n === '..' || n.startsWith('../') || n.split('/').includes('..')) throw new Fail(EXIT.REFUSED, `path escapes repository: ${rel}`);
  const abs = path.resolve(root, n);
  let probe = abs;
  while (!exists(probe)) probe = path.dirname(probe);
  const rr = fs.realpathSync(root), rp = fs.realpathSync(probe); // symlink / junction escape: nearest existing ancestor must stay inside
  if (rp !== rr && !rp.startsWith(rr + path.sep)) throw new Fail(EXIT.REFUSED, `path resolves outside repository: ${rel}`);
  if (exists(abs) && fs.lstatSync(abs).isDirectory()) throw recoverable(EXIT.REFUSED, `${rel} is a directory`, [`write a file inside it, e.g. ${n}/<name>.md`]);
  return { rel: n, abs };
}

export function ensureLocal(root) {
  const d = path.join(root, MEM, 'local');
  try { if (fs.lstatSync(d).isSymbolicLink()) throw new Fail(EXIT.REFUSED, `${MEM}/local is a symlink; refusing to write machine-local state through it`); } catch (e) { if (e instanceof Fail) throw e; }
  if (!exists(d)) {
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, '.gitignore'), '*\n'); // self-ignoring; the user's .gitignore is never edited
  }
  return d;
}

// Snapshot read: content and hash come from the SAME bytes, so a later `write --expect-hash` is a true compare-and-swap.
export function readSnapshot(root, rel) {
  const { rel: n, abs } = assertSafeRel(root, rel);
  if (!exists(abs)) return { path: n, exists: false, content: '', hash: 'none', size: 0, mtime: null, mode: null, invalidUtf8: false };
  const buf = fs.readFileSync(abs), st = fs.statSync(abs);
  let invalid = false, content;
  try { content = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { invalid = true; content = buf.toString('utf8'); }
  return { path: n, exists: true, content, hash: hashBuf(buf), size: buf.length, mtime: st.mtime.toISOString(), mode: (st.mode & 0o777).toString(8), invalidUtf8: invalid };
}
export const hashOf = (root, rel) => readSnapshot(root, rel).hash;

// Cross-process lock in the git dir (outside the worktree: taking it never alters the project's files).
function lockFile(ctx) {
  if (ctx.git) {
    if (!ctx.cache.gitdir) ctx.cache.gitdir = fs.realpathSync(spawnSync('git', ['rev-parse', '--absolute-git-dir'], { cwd: ctx.root, encoding: 'utf8' }).stdout.trim());
    return path.join(ctx.cache.gitdir, 'ai-switch.lock');
  }
  return path.join(ensureLocal(ctx.root), 'lock');
}
export function withLock(ctx, fn) {
  const lp = lockFile(ctx), t0 = Date.now();
  let fd;
  const token = `${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
  for (;;) {
    try { fd = fs.openSync(lp, 'wx'); fs.writeSync(fd, `${token} ${new Date().toISOString()}\n`); break; } catch (e) {
      // Windows reports a lock file that is pending deletion (just released by another process) as EPERM/EACCES/EBUSY, not EEXIST: wait and retry
      if (!['EEXIST', 'EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
      try { if (Date.now() - fs.statSync(lp).mtimeMs > 30000) fs.unlinkSync(lp); } catch { /* raced with release */ }
      if (Date.now() - t0 > 8000) throw recoverable(EXIT.CONFLICT, 'another ai-switch write holds the local lock', ['wait a few seconds and retry the SAME command (a stale lock expires after 30s)'], { transient: true });
      sleep(15 + Math.floor(Math.random() * 35));
    }
  }
  try { return fn(); } finally {
    try { fs.closeSync(fd); } catch { /* ignore */ }
    // only remove the lock if it is still OURS (a stale-expiry may have let another process take it over)
    try { if (fs.readFileSync(lp, 'utf8').startsWith(token + ' ')) fs.unlinkSync(lp); } catch { /* ignore */ }
  }
}
export const staleLock = (ctx) => { try { const lp = lockFile(ctx); return exists(lp) ? { path: lp, ageSec: Math.round((Date.now() - fs.statSync(lp).mtimeMs) / 1000) } : null; } catch { return null; } };

export const VALID_TARGETS = ['PROGRESS.md', `${MEM}/STATE.md`, `${MEM}/CONSTRAINTS.md`, `${MEM}/DECISIONS.md`, `${MEM}/tasks/TASK-<n>.md`, `${MEM}/archive/<name>.md`, `${MEM}/archive/INDEX.md`];
// Deterministic correction for a wrong location of ARCHIVE text (e.g. docs/archive/x.md, archive/x.md, ai-switch/archive/x.md):
// the part after the `archive` segment is kept and re-rooted under .ai-switch/archive/. Anything else has no safe automatic fix.
export function suggestMemoryPath(n) {
  const parts = n.split('/'), i = parts.findIndex((p) => /^archives?$/i.test(p));
  if (i >= 0 && i < parts.length - 1) return `${MEM}/archive/${parts.slice(i + 1).join('/')}`;
  if (/^archive[-_.]/i.test(parts[parts.length - 1])) return `${MEM}/archive/${parts[parts.length - 1]}`;
  return null;
}

export function writeAtomic(ctx, rel, content, { expectHash } = {}) {
  const { rel: n, abs } = assertSafeRel(ctx.root, rel);
  if (!isMemoryPath(n)) { const fix = suggestMemoryPath(n); throw recoverable(EXIT.REFUSED, `ai-switch only writes PROGRESS.md and ${MEM}/** (got ${n})`, [...(fix ? [`use ${fix} instead`] : []), `valid targets: ${VALID_TARGETS.join(', ')}`], { valid: VALID_TARGETS, ...(fix ? { suggestedPath: fix } : {}) }); }
  if (!content.endsWith('\n')) content += '\n';
  const hits = scanText(content);
  if (hits.length) throw new Fail(EXIT.SECRETS, `likely secret in content (${hits.map((h) => `line ${h.line}: ${h.rule}`).join('; ')}); remove it and retry`);
  return withLock(ctx, () => {
    let mode;
    const cur = exists(abs) ? (mode = fs.statSync(abs).mode & 0o777, hashBuf(fs.readFileSync(abs))) : 'none';
    if (expectHash !== undefined && cur !== expectHash) {
      throw new Fail(EXIT.CONFLICT, `${n} changed since you read it (you had ${String(expectHash).slice(0, 12)}, now ${cur.slice(0, 12)}). Re-read it with \`read\`, merge the other change into your content, and write again. Do not retry with the new hash and your old content.`, { class: 'reconcile', suggest: [`run: read ${n}`, 'merge the other change into your content', `write again with the NEW --expect-hash (at most twice; never reuse the new hash with your old content)`], path: n, expectedHash: expectHash, currentHash: cur, exists: cur !== 'none' });
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const tmp = path.join(path.dirname(abs), `.tmp-${process.pid}-${crypto.randomBytes(3).toString('hex')}-${path.basename(abs)}`);
    try {
      const fd = fs.openSync(tmp, 'w', mode ?? 0o666);
      fs.writeSync(fd, content);
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      if (mode !== undefined) { try { fs.chmodSync(tmp, mode); } catch { /* not supported (e.g. Windows) */ } }
      fs.renameSync(tmp, abs); // atomic replace on POSIX; on Windows Node uses MoveFileEx(REPLACE_EXISTING) and can fail if the target is open elsewhere
    } catch (e) { try { fs.unlinkSync(tmp); } catch { /* ignore */ } throw e; }
    return { path: n, hash: hashBuf(Buffer.from(content)) };
  });
}
