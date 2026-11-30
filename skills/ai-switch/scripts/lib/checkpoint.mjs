// Checkpoint plumbing: read / write (compare-and-swap) / hash / stamp / finalize.
import fs from 'node:fs';
import { DEFAULT_CFG, EXIT, MEM, Fail, META_RE, emit, isMemoryPath, nowIso, recoverable, retryReconcile } from './util.mjs';
import { gitState, safeCommit, srcFingerprint } from './git.mjs';
import { checkpointId, detectMode, journal, readConfig, readMeta } from './core.mjs';
import { assertSafeRel, readSnapshot, suggestMemoryPath, writeAtomic } from './fsafe.mjs';
import { currentSessionId, readSessions, cmdSession } from './tasks.mjs';
import { validateData } from './admin.mjs';
import { createSnapshot } from './recovery.mjs';
import { detectData } from './detect.mjs';

export function cmdRead(ctx, flags, pos) {
  if (!pos[0]) throw new Fail(EXIT.USAGE, 'usage: read <PROGRESS.md|.ai-switch/...> [--json]');
  const s = readSnapshot(ctx.root, pos[0]);
  if (flags.json) return process.stdout.write(JSON.stringify(s, null, 2) + '\n');
  if (s.invalidUtf8) process.stderr.write('warning: file is not valid UTF-8; content shown with replacement characters\n');
  process.stdout.write(`hash: ${s.hash}${s.exists ? '' : ' (file does not exist: create it with --expect-hash none)'}\n---\n${s.content}`);
}

export function cmdHash(ctx, flags, pos) {
  const s = readSnapshot(ctx.root, pos[0] || '');
  emit(flags, { hash: s.hash }, s.hash);
}

export function cmdWrite(ctx, flags, pos) {
  let rel = pos[0];
  if (!rel) throw new Fail(EXIT.USAGE, 'usage: write <PROGRESS.md|.ai-switch/...> [--expect-hash H|none] < content');
  let content = ''; try { content = fs.readFileSync(0, 'utf8'); } catch { /* no stdin */ }
  if (!content.trim()) throw new Fail(EXIT.USAGE, 'empty stdin; refusing to write an empty file');
  // Self-heal a wrongly placed ARCHIVE path (inside the repo only): re-root under .ai-switch/archive/. Escapes/symlinks were already
  // rejected by assertSafeRel as critical and are never "corrected". Everything else gets an actionable, recoverable error from writeAtomic.
  let corrected = null; const asked = assertSafeRel(ctx.root, rel).rel;
  if (!isMemoryPath(asked)) {
    const fix = suggestMemoryPath(asked);
    if (fix) {
      const target = assertSafeRel(ctx.root, fix).rel;
      if (readSnapshot(ctx.root, target).exists && flags['expect-hash'] === undefined) throw recoverable(EXIT.REFUSED, `${asked} is not a valid location; the corrected path ${target} already exists`, [`run: read ${target}, merge, then write ${target} --expect-hash <hash>`], { suggestedPath: target });
      corrected = { from: asked, to: target }; rel = target;
      process.stderr.write(`note: ${asked} is not a supported location; archive text goes under ${MEM}/archive/. Wrote ${target} instead.\n`);
    }
  }
  const cur = readSnapshot(ctx.root, rel);
  if (flags['expect-hash'] === undefined && cur.exists) process.stderr.write(`warning: no --expect-hash: overwriting ${cur.path} unconditionally. Use \`read\` first and pass its hash so concurrent edits are detected.\n`);
  if (rel === 'PROGRESS.md' && !META_RE.test(content)) { const m = META_RE.exec(cur.content); if (m) content = content.replace(/\s*$/, '\n\n') + m[0] + '\n'; } // carry the marker over; `stamp` refreshes it
  const r = writeAtomic(ctx, rel, content, { expectHash: flags['expect-hash'] });
  emit(flags, { written: r.path, hash: r.hash, ...(corrected ? { corrected } : {}) }, `wrote ${r.path} (atomic) hash=${r.hash.slice(0, 12)}${corrected ? ` [corrected from ${corrected.from}]` : ''}`);
}

export function stampCheckpoint(ctx, flags = {}) {
  const snap = readSnapshot(ctx.root, 'PROGRESS.md');
  if (!snap.exists) throw recoverable(EXIT.NO_EVIDENCE, 'PROGRESS.md does not exist', ['run: init (creates a Lite PROGRESS.md), fill it in with read/write, then finalize again']);
  const st = gitState(ctx), sid = currentSessionId(flags), sess = sid ? readSessions(ctx).find((s) => s.id === sid) : null;
  const meta = { schema: 2, fpv: 2, baseline: st.head, fingerprint: srcFingerprint(ctx, null), branch: st.branch, worktree: st.worktree.id, session: sid || null, agent: flags.agent || sess?.agent || null, updated: nowIso(), ended: !!flags.ended, mode: (() => { try { return detectMode(ctx).mode; } catch { return null; } })(),/* a corrupt config must not block the checkpoint */ ...(flags.recovered ? { recovered: true } : {}) };
  meta.id = checkpointId(meta);
  const line = `<!-- ai-switch:meta ${JSON.stringify(meta)} -->`;
  const text = META_RE.test(snap.content) ? snap.content.replace(META_RE, line) : snap.content.replace(/\s*$/, '\n\n') + line + '\n';
  writeAtomic(ctx, 'PROGRESS.md', text, { expectHash: snap.hash });
  journal(ctx, { event: 'checkpoint', id: meta.id, agent: meta.agent, ended: meta.ended, head: st.head ? st.head.slice(0, 10) : null });
  return meta;
}
export function cmdStamp(ctx, flags) {
  const m = stampCheckpoint(ctx, flags);
  emit(flags, m, `stamped checkpoint ${m.id}: baseline=${(m.baseline || 'none').slice(0, 10)} fingerprint=${m.fingerprint} ended=${m.ended}`);
}

// finalize = validate -> stamp (clean stop) -> local snapshot -> release session -> optional memory-only commit.
// Outcomes (never blur them):
//   complete — every step succeeded                       exit 0
//   partial  — the PROGRESS.md checkpoint is valid and resumable, but an optional step failed (snapshot/session/commit/
//              tolerated validation under --minimal)       exit 9, `failed` lists each step with its class + suggestion
//   failed   — no checkpoint was created ("checkpoint NOT created")   exit 1/3/5/7/8 as before
// `--minimal`: quota-saver. Stamps PROGRESS.md (+ releases the session) and skips the snapshot and the commit; problems in optional memory files are reported, not blocking.
const failedStep = (step, e) => ({ step, code: e.code ?? 70, class: e.class || 'internal', message: String(e.message).split('\n')[0], suggest: e.suggest || [] });
export function cmdFinalize(ctx, flags) {
  const minimal = !!flags.minimal, failed = [], steps = [];
  const run = (name, fn) => { try { const r = fn(); steps.push({ step: name, status: 'ok' }); return r; } catch (e) { failed.push(failedStep(name, e)); steps.push({ step: name, status: 'failed' }); return null; } };
  let cfg; try { cfg = readConfig(ctx); } catch (e) { cfg = { ...DEFAULT_CFG, git: 'manual' }; failed.push(failedStep('config', e)); } // a corrupt config must not block the checkpoint; git stays manual
  const v = validateData(ctx);
  const secrets = v.errors.filter((e) => /likely secret/.test(e));
  if (secrets.length || (!v.ok && !minimal)) {
    throw new Fail(EXIT.INVALID, `checkpoint NOT created: memory is invalid; fix before finalizing:\n  ${v.errors.join('\n  ')}`, { class: 'recoverable', status: 'failed', errors: v.errors, suggest: [secrets.length ? 'remove the secret values (do not repeat them) and rewrite the file' : 'fix each listed error with read -> edit -> write --expect-hash (at most twice)', ...(secrets.length ? [] : ['low on quota or cannot fix it: run `finalize --minimal` to stamp PROGRESS.md only (reported as PARTIAL)'])] });
  }
  if (!v.ok) failed.push({ step: 'validate', code: EXIT.INVALID, class: 'recoverable', message: `${v.errors.length} problem(s) in optional memory files: ${v.errors.slice(0, 3).join('; ')}${v.errors.length > 3 ? '; …' : ''}`, suggest: ['fix them later with `validate`, then rerun `finalize`'] });
  let meta;
  try { meta = retryReconcile(() => stampCheckpoint(ctx, { ...flags, ended: true })); steps.push({ step: 'stamp', status: 'ok' }); } // re-derived from a fresh read each attempt: safe to repeat
  catch (e) { if (e instanceof Fail) throw new Fail(e.code, `checkpoint NOT created: ${e.message}`, { ...(e.data || {}), status: 'failed', class: e.class, suggest: e.suggest }); throw e; }
  const sid = currentSessionId(flags);
  if (sid && readSessions(ctx).some((s) => s.id === sid)) run('session-release', () => cmdSession(ctx, { quiet: true, session: sid }, ['release']));
  let snap = null, committed = null; const notes = [...v.warnings];
  if (minimal) steps.push({ step: 'snapshot', status: 'skipped' }, { step: 'commit', status: 'skipped' });
  else {
    snap = run('snapshot', () => createSnapshot(ctx, 'finalize', { checkpoint: meta.id }));
    if (cfg.git === 'checkpoint' || cfg.git === 'session') {
      committed = run('commit', () => {
        ctx.detected = detectData(ctx).types;
        const st = gitState({ ...ctx, cache: {} }), files = st.entries.filter((e) => isMemoryPath(e.path)).map((e) => e.path);
        return files.length ? safeCommit({ ...ctx, cache: {} }, cfg, files, flags.m || 'chore(ai-switch): checkpoint') : null;
      });
    } else { notes.push(`git mode '${cfg.git}': nothing committed. Commit PROGRESS.md and .ai-switch/ yourself if the user wants the checkpoint in history.`); steps.push({ step: 'commit', status: 'skipped' }); }
  }
  const status = failed.length ? 'partial' : 'complete';
  journal(ctx, { event: 'finalize', id: meta.id, status, failed: failed.map((f) => f.step) });
  if (status === 'partial') process.exitCode = EXIT.PARTIAL;
  emit(flags, { status, checkpoint: meta, snapshot: snap ? snap.id : null, committed, steps, failed, warnings: notes }, [
    status === 'complete' ? `checkpoint COMPLETE: ${meta.id} (clean stop)${snap ? `, snapshot ${snap.id}` : ''}` : `checkpoint PARTIAL: ${meta.id} is valid and resumable (PROGRESS.md stamped); ${failed.length} step(s) did NOT complete:`,
    ...failed.flatMap((f) => [`  - ${f.step} [${f.class}]: ${f.message}`, ...f.suggest.map((s) => `      try: ${s}`)]),
    committed ? `committed ${committed.commit} (${committed.files.length} memory file(s)); not pushed` : 'not committed', ...notes.map((n) => `note: ${n}`)].join('\n'));
}
