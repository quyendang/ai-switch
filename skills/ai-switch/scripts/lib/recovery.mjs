// Interrupted-session recovery: evidence report, local snapshots, drift diff, history.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EXIT, Fail, META_RE, MEM, emit, exists, isMemoryPath, nowIso, readText } from './util.mjs';
import { git, gitState, checkpointDrift } from './git.mjs';
import { readConfig, readMeta, readJournal, journal, validBaseline } from './core.mjs';
import { ensureLocal, readSnapshot, writeAtomic, staleLock } from './fsafe.mjs';
import { annotate, readVerify } from './verify.mjs';
import { readSessions } from './tasks.mjs';
import { tasksIn } from './tasks.mjs';

const hbuf = (b) => crypto.createHash('sha256').update(b).digest('hex');
export function memoryFiles(root) {
  const out = []; if (exists(path.join(root, 'PROGRESS.md'))) out.push('PROGRESS.md');
  const walk = (d) => { const abs = path.join(root, d); if (!exists(abs)) return; for (const e of fs.readdirSync(abs, { withFileTypes: true })) { if (['local', 'backups'].includes(e.name) && d === MEM) continue; const rel = `${d}/${e.name}`; if (e.isDirectory()) walk(rel); else if (/\.(md|json)$/.test(e.name) && !e.name.startsWith('.tmp-')) out.push(rel); } };
  walk(MEM); return out.sort();
}

export function createSnapshot(ctx, reason, extra = {}) {
  const dir = path.join(ensureLocal(ctx.root), 'snapshots'), id = `${nowIso().replace(/\D/g, '').slice(0, 14)}-${crypto.randomBytes(2).toString('hex')}`;
  const d = path.join(dir, id); fs.mkdirSync(d, { recursive: true });
  const files = {};
  for (const rel of memoryFiles(ctx.root)) { const b = fs.readFileSync(path.join(ctx.root, rel)); files[rel] = hbuf(b); fs.mkdirSync(path.dirname(path.join(d, 'files', rel)), { recursive: true }); fs.writeFileSync(path.join(d, 'files', rel), b); }
  const st = gitState(ctx), m = readMeta(ctx.root);
  const man = { id, created: nowIso(), reason, head: st.head, branch: st.branch, checkpoint: m.state === 'ok' ? m.meta.id || null : null, files, ...extra };
  fs.writeFileSync(path.join(d, 'manifest.json'), JSON.stringify(man, null, 2));
  journal(ctx, { event: 'snapshot', id, reason });
  return man;
}
const listSnaps = (root) => { const d = path.join(root, MEM, 'local', 'snapshots'); return exists(d) ? fs.readdirSync(d).sort().map((id) => { try { return JSON.parse(readText(path.join(d, id, 'manifest.json'))); } catch { return null; } }).filter(Boolean) : []; };

export function cmdSnapshot(ctx, flags, pos) {
  const op = pos[0] || 'list', all = listSnaps(ctx.root);
  if (op === 'create') { const m = createSnapshot(ctx, flags.reason || 'manual'); return emit(flags, m, `snapshot ${m.id} (${Object.keys(m.files).length} file(s)); machine-local, not committed`); }
  if (op === 'list') return emit(flags, all, all.length ? all.map((s) => `${s.id} ${s.reason} files=${Object.keys(s.files).length} head=${(s.head || '-').slice(0, 8)}`).join('\n') : 'no snapshots');
  const s = all.find((x) => x.id === pos[1]); if (!s) throw new Fail(EXIT.NO_EVIDENCE, `no such snapshot: ${pos[1] || '(id missing)'}`, { class: 'recoverable', valid: all.map((x) => x.id), suggest: ['run: snapshot list', 'pass one of the listed ids'] });
  if (op === 'show') return emit(flags, s, JSON.stringify(s, null, 2));
  if (op === 'restore') {
    const plan = Object.keys(s.files).map((rel) => ({ rel, differs: readSnapshot(ctx.root, rel).hash !== s.files[rel] })).filter((x) => x.differs);
    if (!flags.apply) return emit(flags, { dryRun: true, wouldRestore: plan.map((p) => p.rel) }, `DRY RUN: would restore ${plan.length} memory file(s): ${plan.map((p) => p.rel).join(', ') || '-'}. A pre-restore snapshot is taken first. Pass --apply.`);
    const pre = createSnapshot(ctx, `pre-restore of ${s.id}`);
    for (const p of plan) writeAtomic(ctx, p.rel, readText(path.join(ctx.root, MEM, 'local', 'snapshots', s.id, 'files', p.rel)));
    return emit(flags, { restored: plan.map((p) => p.rel), preRestoreSnapshot: pre.id }, `restored ${plan.length} file(s); previous state kept as snapshot ${pre.id}`);
  }
  throw new Fail(EXIT.USAGE, 'usage: snapshot create [--reason R] | list | show ID | restore ID [--apply]');
}

export function cmdDiff(ctx, flags) {
  const st = gitState(ctx), m = readMeta(ctx.root), out = { checkpoint: m.state, drift: null, baseline: null, commitsSince: [], changedSinceBaseline: [], dirty: [], memoryChangedSinceSnapshot: [] };
  if (m.state === 'ok') {
    out.drift = checkpointDrift(ctx, m.meta) || 'fresh'; out.baseline = m.meta.baseline;
    if (m.meta.baseline && ctx.git) {
      out.commitsSince = (git(ctx.root, ['log', '--format=%h %s', '-n', '30', `${m.meta.baseline}..HEAD`], { allowFail: true }) || '').split('\n').filter(Boolean);
      out.changedSinceBaseline = (git(ctx.root, ['diff', '--name-status', m.meta.baseline, 'HEAD'], { allowFail: true }) || '').split('\n').filter(Boolean).filter((l) => !isMemoryPath(l.split('\t').slice(1).join('')));
    }
  }
  out.dirty = st.entries.filter((e) => !isMemoryPath(e.path)).map((e) => `${e.X === '?' ? '?' : e.X !== ' ' ? e.X : e.Y} ${e.path}`);
  const snap = listSnaps(ctx.root).pop();
  if (snap) out.memoryChangedSinceSnapshot = Object.keys(snap.files).filter((rel) => readSnapshot(ctx.root, rel).hash !== snap.files[rel]);
  emit(flags, out, [`checkpoint: ${out.checkpoint}, drift: ${out.drift || 'n/a'}`, `commits since baseline: ${out.commitsSince.length}`, ...out.commitsSince.slice(0, 10).map((c) => '  ' + c), `files changed baseline->HEAD (non-memory): ${out.changedSinceBaseline.length}`, ...out.changedSinceBaseline.slice(0, 15).map((c) => '  ' + c), `uncommitted (non-memory): ${out.dirty.length}`, ...out.dirty.slice(0, 15).map((c) => '  ' + c), ...(snap ? [`memory files changed since latest snapshot ${snap.id}: ${out.memoryChangedSinceSnapshot.join(', ') || 'none'}`] : [])].join('\n'));
}

export function cmdHistory(ctx, flags) {
  const lim = +flags.limit || 15, j = readJournal(ctx.root).slice(-lim).reverse();
  const g = ctx.git ? (git(ctx.root, ['log', '-n', String(lim), '--format=%h %ad %s', '--date=short', '--', 'PROGRESS.md'], { allowFail: true }) || '').split('\n').filter(Boolean) : [];
  emit(flags, { journal: j, gitLog: g }, [`local journal (${j.length}):`, ...j.map((e) => `  ${e.at} ${e.event} ${e.id || ''} ${e.agent || ''}${e.ended ? ' (clean stop)' : ''}`), `git history of PROGRESS.md (${g.length}):`, ...g.map((l) => '  ' + l)].join('\n'));
}

export function cmdRecover(ctx, flags) {
  const st = gitState(ctx), m = readMeta(ctx.root);
  let last = m.state === 'ok' ? { source: 'PROGRESS.md', meta: m.meta } : null;
  if (!last && ctx.git) for (const rev of (git(ctx.root, ['log', '-n', '15', '--format=%H', '--', 'PROGRESS.md'], { allowFail: true }) || '').split('\n').filter(Boolean)) {
    const t = git(ctx.root, ['show', `${rev}:PROGRESS.md`], { allowFail: true }), mm = t && META_RE.exec(t);
    if (mm) { try { const meta = JSON.parse(mm[1]); if (!validBaseline(meta.baseline)) continue; last = { source: `git:${rev.slice(0, 10)}:PROGRESS.md`, meta }; break; } catch { /* older */ } }
  }
  const base = last?.meta?.baseline || null;
  const since = base && ctx.git ? (git(ctx.root, ['log', '--format=%h %s', '-n', '30', `${base}..HEAD`], { allowFail: true }) || '').split('\n').filter(Boolean) : [];
  const files = base && ctx.git ? (git(ctx.root, ['diff', '--name-status', base, 'HEAD'], { allowFail: true }) || '').split('\n').filter(Boolean) : [];
  const dirty = [...new Set([...st.staged, ...st.unstaged, ...st.untracked])].filter((f) => !isMemoryPath(f));
  const mt = dirty.map((f) => { try { return { path: f, mtime: fs.statSync(path.join(ctx.root, f)).mtime.toISOString() }; } catch { return { path: f, mtime: null }; } }).sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)));
  let verify = []; try { verify = annotate(ctx, readVerify(ctx)).map((r) => ({ id: r.id, kind: r.kind, provenance: r.provenance, result: r.result, freshness: r.freshness })); } catch { /* corrupt */ }
  const sessions = readSessions(ctx).filter((s) => s.state === 'active').map((s) => ({ id: s.id, agent: s.agent, task: s.taskId, lastActivity: s.lastActivity, stale: s.stale }));
  const leftovers = []; const walk = (d) => { if (!exists(d)) return; for (const f of fs.readdirSync(d, { withFileTypes: true })) { if (f.name === 'local') continue; const p = path.join(d, f.name); f.isDirectory() ? walk(p) : f.name.startsWith('.tmp-') && leftovers.push(path.relative(ctx.root, p).split(path.sep).join('/')); } }; walk(path.join(ctx.root, MEM));
  const data = {
    provenance: { checkpoint: 'explicit (claims written by an agent, unverified)', git: 'observed', mtimes: 'observed (file times are a weak signal)', conclusions: 'YOU must label each as explicit|observed|inferred|unknown' },
    lastValidCheckpoint: last, checkpointState: m.state, checkpointDrift: last ? checkpointDrift(ctx, last.meta) || 'fresh' : 'no-checkpoint',
    git: { branch: st.branch, detached: st.detached, head: st.head, mergeState: st.mergeState, staged: st.staged, unstaged: st.unstaged, untracked: st.untracked },
    commitsSinceBaseline: since, filesChangedBetweenBaselineAndHead: files, dirtyFilesNewestFirst: mt.slice(0, 40), verification: verify,
    activeSessions: sessions, tasksInProgress: tasksIn(ctx.root).filter((t) => ['partial', 'implemented', 'blocked'].includes(t.f.status) || t.f.owner).map((t) => ({ id: t.id, status: t.f.status, owner: t.f.owner || null })),
    snapshots: listSnaps(ctx.root).slice(-3).map((s) => ({ id: s.id, reason: s.reason })), leftoverTempFiles: leftovers, lock: staleLock(ctx),
    rules: ['never reset/stash/clean/overwrite user changes', 'never invent intent, decisions, test results or completion', 'write recovered checkpoint with `write --expect-hash`, then `stamp --recovered`'],
  };
  emit(flags, data, [`last valid checkpoint: ${last ? `${last.source} (${last.meta.updated}, agent ${last.meta.agent || '?'}, clean-stop=${!!last.meta.ended})` : 'NONE (reconstruct from git + files only)'}`, `drift vs checkpoint: ${data.checkpointDrift}`, `commits since baseline: ${since.length}`, ...since.slice(0, 10).map((c) => '  ' + c), `dirty files (non-memory): ${dirty.length}`, ...mt.slice(0, 10).map((f) => `  ${f.path} (${f.mtime || '?'})`), `verification: ${verify.length} record(s), ${verify.filter((v) => v.freshness === 'stale').length} stale`, ...(sessions.length ? [`active sessions: ${sessions.map((s) => `${s.id}${s.stale ? '(stale)' : ''}`).join(', ')}`] : []), ...(leftovers.length ? [`leftover temp files: ${leftovers.join(', ')}`] : []), 'Label every conclusion explicit|observed|inferred|unknown. Do not discard/stash/reset anything.'].join('\n'));
}
