// 1.x -> 2.x migration with a manifest written BEFORE any change (rollback works after an interruption).
import fs from 'node:fs';
import path from 'node:path';
import { EXIT, Fail, MEM, TPL_DIR, bodyOf, emit, exists, isMemoryPath, nowIso, readText, sections, norm } from './util.mjs';
import { detectMode, readConfig, readMeta } from './core.mjs';
import { assertSafeRel, readSnapshot, writeAtomic } from './fsafe.mjs';
import { stampCheckpoint } from './checkpoint.mjs';

// The manifest lives in the repo, so it is untrusted input: every path in it is re-validated before anything is moved or restored.
function loadManifest(mj) {
  let man;
  try { man = JSON.parse(readText(mj)); } catch { throw new Fail(EXIT.CORRUPT, `${MEM}/backups/migration.json is not valid JSON; inspect it by hand (your original is in ${MEM}/backups/)`); }
  if (!man || typeof man !== 'object' || Array.isArray(man)) throw new Fail(EXIT.CORRUPT, 'migration manifest has an unexpected shape');
  return man;
}
function validateManifest(root, man) {
  const bad = (why) => new Fail(EXIT.REFUSED, `migration manifest refused (${why}); nothing was changed`);
  if (typeof man.backup !== 'string' || !man.backup.startsWith(`${MEM}/backups/`)) throw bad('backup is not inside ' + MEM + '/backups/');
  if (!Array.isArray(man.created)) throw bad('created is not a list');
  const backup = assertSafeRel(root, man.backup).rel;
  const created = man.created.map((c) => {
    if (typeof c !== 'string') throw bad('non-string path');
    const r = assertSafeRel(root, c).rel;
    if (!isMemoryPath(r) || r === 'PROGRESS.md' || r.startsWith(`${MEM}/backups/`) || r.startsWith(`${MEM}/local/`)) throw bad(`path not allowed: ${c}`);
    return r;
  });
  return { backup, created };
}

export function cmdMigrate(ctx, flags) {
  const root = ctx.root, pp = path.join(root, 'PROGRESS.md'), mj = path.join(root, MEM, 'backups', 'migration.json');
  const ts = nowIso().replace(/\D/g, '').slice(0, 14);
  if (flags.rollback) {
    if (!exists(mj)) throw new Fail(EXIT.NO_EVIDENCE, 'no migration to roll back');
    const man = loadManifest(mj), ok = validateManifest(root, man), dest = path.join(root, MEM, 'backups', `rolled-back-${ts}`);
    if (!exists(path.join(root, ok.backup))) throw new Fail(EXIT.NO_EVIDENCE, `backup ${ok.backup} is missing; cannot roll back safely`);
    fs.mkdirSync(dest, { recursive: true });
    if (exists(pp)) fs.copyFileSync(pp, path.join(dest, 'PROGRESS.migrated.md'));
    fs.copyFileSync(path.join(root, ok.backup), pp); // restore the original bytes exactly
    if (typeof man.priorConfig === 'string') writeAtomic(ctx, `${MEM}/config.json`, man.priorConfig); // config existed before: put its previous content back
    for (const c of ok.created) { const a = path.join(root, c); if (exists(a)) { fs.mkdirSync(path.dirname(path.join(dest, c)), { recursive: true }); fs.renameSync(a, path.join(dest, c)); } }
    fs.renameSync(mj, path.join(dest, 'migration.json'));
    return emit(flags, { rolledBack: true }, `rolled back: PROGRESS.md restored from ${ok.backup}; migration files moved (not deleted) to ${norm(path.relative(root, dest))}`);
  }
  if (!exists(pp)) throw new Fail(EXIT.NO_EVIDENCE, 'no PROGRESS.md: nothing to migrate (use `init`)');
  const to = flags.to || 'advanced';
  if (!['lite', 'advanced'].includes(to)) throw new Fail(EXIT.USAGE, '--to must be lite|advanced');
  if (exists(mj)) { const man = loadManifest(mj); return emit(flags, { status: man.state === 'complete' ? 'already-migrated' : 'interrupted', manifest: man }, man.state === 'complete' ? 'already migrated: nothing to do (idempotent). Undo: migrate --rollback' : 'a previous migration was interrupted. Your original is safe in the backup. Run `migrate --rollback` to restore it, then migrate again.'); }
  const cfg = readConfig(ctx), m = readMeta(root);
  if (cfg.exists && cfg.mode === 'advanced') return emit(flags, { status: 'already-advanced' }, 'already advanced: nothing to do (idempotent)');
  if (to === 'lite' && m.state === 'ok') return emit(flags, { status: 'already-v2' }, 'already a 2.x lite checkpoint: nothing to do');
  const text = readText(pp), { pre, secs } = sections(text);
  const by = (...n) => secs.filter((s) => n.some((x) => s.title.toLowerCase().startsWith(x)));
  const plan = to === 'lite' ? ['backup PROGRESS.md', 'append ai-switch:meta marker (content otherwise unchanged)'] : ['backup PROGRESS.md', 'STATE.md <- current task, todo, files, blockers, next up, environment, unknown sections (verbatim)', 'DECISIONS.md <- each decision bullet as D-n (source: migrated)', 'CONSTRAINTS.md <- "Constraints" bullets only if the section exists (source: user)', 'archive/changelog-v1.md <- Changelog (verbatim)', 'PROGRESS.md <- short entry point', 'config.json (mode advanced, git manual)'];
  if (!flags.apply) return emit(flags, { dryRun: true, plan }, ['DRY RUN (pass --apply to execute; nothing changed):', ...plan.map((p) => '  - ' + p), 'Rollback afterwards: migrate --rollback'].join('\n'));
  const backupRel = `${MEM}/backups/PROGRESS.v1.${ts}.md`;
  fs.mkdirSync(path.join(root, MEM, 'backups'), { recursive: true }); fs.copyFileSync(pp, path.join(root, backupRel));
  const core = [`${MEM}/STATE.md`, `${MEM}/DECISIONS.md`, `${MEM}/CONSTRAINTS.md`];
  const clash = to === 'lite' ? [] : core.filter((f) => exists(path.join(root, f)));
  if (clash.length) throw new Fail(EXIT.REFUSED, `refusing to overwrite existing memory: ${clash.join(', ')}. Move them aside yourself, or keep using the layered files (no migration needed).`);
  const planned = to === 'lite' ? [] : [...core, `${MEM}/archive/changelog-v1.md`, `${MEM}/archive/INDEX.md`, `${MEM}/VERIFY.json`, `${MEM}/config.json`].filter((f) => !exists(path.join(root, f))); // ONLY files this run will create: rollback must never move pre-existing ones
  const cfgPath = path.join(root, MEM, 'config.json');
  const man = { state: 'in-progress', to, backup: backupRel, created: planned, at: nowIso(), ...(to !== 'lite' && exists(cfgPath) ? { priorConfig: readText(cfgPath) } : {}) };
  fs.writeFileSync(mj, JSON.stringify(man, null, 2)); // manifest first
  const put = (rel, c) => writeAtomic(ctx, rel, c, { expectHash: 'none' });
  if (to === 'lite') stampCheckpoint(ctx, {});
  else {
    const cur = by('current task'), dec = by('decisions', 'decision'), con = by('constraints', 'requirements'), log = by('changelog'), nxt = by('next up'), blk = by('blockers');
    const bl = (s) => s.flatMap((x) => bodyOf(x).split('\n').filter((l) => /^\s*[-*]\s+/.test(l)).map((l) => l.replace(/^\s*[-*]\s+/, '')));
    put(`${MEM}/STATE.md`, '# State (migrated from 1.x PROGRESS.md — verbatim sections)\n\n' + secs.filter((s) => !dec.includes(s) && !con.includes(s) && !log.includes(s)).map((s) => s.raw.trim()).join('\n\n'));
    put(`${MEM}/DECISIONS.md`, readText(path.join(TPL_DIR, 'DECISIONS.md')) + bl(dec).map((b, i) => `\n## D-${String(i + 1).padStart(3, '0')} ${b.replace(/\*\*/g, '').slice(0, 60)}\n- source: migrated (original provenance unknown)\n- status: active\n- rationale: ${b}\n`).join(''));
    const cb = bl(con);
    put(`${MEM}/CONSTRAINTS.md`, readText(path.join(TPL_DIR, 'CONSTRAINTS.md')) + (cb.length ? cb.map((b, i) => `\n## C-${String(i + 1).padStart(3, '0')} ${b.slice(0, 60)}\n- source: user\n- status: active\n${b}\n`).join('') : '\n<!-- No constraints migrated: 1.x had no constraints section and user intent cannot be inferred. Review D-n entries for requirements. -->\n'));
    if (log.length && planned.includes(`${MEM}/archive/changelog-v1.md`)) put(`${MEM}/archive/changelog-v1.md`, '# 1.x changelog (verbatim)\n\n' + log.map((s) => s.raw).join('\n'));
    if (planned.includes(`${MEM}/archive/INDEX.md`)) put(`${MEM}/archive/INDEX.md`, '# Archive index\n\n' + (log.length ? `- changelog-v1 | ${MEM}/archive/changelog-v1.md\n` : ''));
    if (planned.includes(`${MEM}/VERIFY.json`)) put(`${MEM}/VERIFY.json`, JSON.stringify({ schema: 2, records: [] }, null, 2));
    if (planned.includes(`${MEM}/config.json`)) put(`${MEM}/config.json`, JSON.stringify({ schema: 2, mode: 'advanced', git: 'manual', budget: 'standard' }, null, 2));
    else { const snap = readSnapshot(root, `${MEM}/config.json`); let c = {}; try { c = JSON.parse(snap.content); } catch { /* validated earlier by readConfig */ } writeAtomic(ctx, `${MEM}/config.json`, JSON.stringify({ ...c, mode: 'advanced' }, null, 2), { expectHash: snap.hash }); }
    ctx.cache = {}; // config now exists
    const head = pre.split('\n').filter((l) => l.trim() && !l.startsWith('>')).slice(0, 6).join('\n');
    const first = nxt[0] ? bodyOf(nxt[0]).split('\n').find((l) => l.trim()) || '' : '';
    writeAtomic(ctx, 'PROGRESS.md', `${head}\n\n<!-- migrated from ai-switch 1.x; original preserved at ${backupRel} -->\n\n## Current task\n\n${cur[0] ? bodyOf(cur[0]).slice(0, 600) : '(see STATE.md)'}\n\n## Blockers\n\n${blk[0] ? bodyOf(blk[0]).slice(0, 400) : 'none recorded'}\n\n## Next action\n\n${first || '(see STATE.md)'}\n\n## Memory\n\n- Active state: ${MEM}/STATE.md\n- Constraints: ${MEM}/CONSTRAINTS.md\n- Decisions: ${MEM}/DECISIONS.md\n- Archive index: ${MEM}/archive/INDEX.md\n`);
    stampCheckpoint(ctx, {});
  }
  man.state = 'complete'; man.created = man.created.filter((c) => exists(path.join(root, c)));
  fs.writeFileSync(mj, JSON.stringify(man, null, 2));
  emit(flags, { migrated: to, backup: backupRel, created: man.created }, `migrated to ${to}. Original saved: ${backupRel}. Created: ${man.created.join(', ') || '(none)'}. Undo: migrate --rollback`);
}
