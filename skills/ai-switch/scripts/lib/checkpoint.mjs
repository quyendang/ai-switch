// Checkpoint plumbing: read / write (compare-and-swap) / hash / stamp / finalize.
import fs from 'node:fs';
import { EXIT, Fail, META_RE, emit, isMemoryPath, nowIso } from './util.mjs';
import { gitState, safeCommit, srcFingerprint } from './git.mjs';
import { checkpointId, detectMode, journal, readConfig, readMeta } from './core.mjs';
import { readSnapshot, writeAtomic } from './fsafe.mjs';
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
  const rel = pos[0];
  if (!rel) throw new Fail(EXIT.USAGE, 'usage: write <PROGRESS.md|.ai-switch/...> [--expect-hash H|none] < content');
  let content = ''; try { content = fs.readFileSync(0, 'utf8'); } catch { /* no stdin */ }
  if (!content.trim()) throw new Fail(EXIT.USAGE, 'empty stdin; refusing to write an empty file');
  const cur = readSnapshot(ctx.root, rel);
  if (flags['expect-hash'] === undefined && cur.exists) process.stderr.write(`warning: no --expect-hash: overwriting ${cur.path} unconditionally. Use \`read\` first and pass its hash so concurrent edits are detected.\n`);
  if (rel === 'PROGRESS.md' && !META_RE.test(content)) { const m = META_RE.exec(cur.content); if (m) content = content.replace(/\s*$/, '\n\n') + m[0] + '\n'; } // carry the marker over; `stamp` refreshes it
  const r = writeAtomic(ctx, rel, content, { expectHash: flags['expect-hash'] });
  emit(flags, { written: r.path, hash: r.hash }, `wrote ${r.path} (atomic) hash=${r.hash.slice(0, 12)}`);
}

export function stampCheckpoint(ctx, flags = {}) {
  const snap = readSnapshot(ctx.root, 'PROGRESS.md');
  if (!snap.exists) throw new Fail(EXIT.NO_EVIDENCE, 'PROGRESS.md does not exist; run `init` or write it first');
  const st = gitState(ctx), sid = currentSessionId(flags), sess = sid ? readSessions(ctx).find((s) => s.id === sid) : null;
  const meta = { schema: 2, fpv: 2, baseline: st.head, fingerprint: srcFingerprint(ctx, null), branch: st.branch, worktree: st.worktree.id, session: sid || null, agent: flags.agent || sess?.agent || null, updated: nowIso(), ended: !!flags.ended, mode: detectMode(ctx).mode, ...(flags.recovered ? { recovered: true } : {}) };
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
export function cmdFinalize(ctx, flags) {
  const cfg = readConfig(ctx), v = validateData(ctx);
  if (!v.ok) throw new Fail(EXIT.INVALID, `memory is invalid; fix before finalizing:\n  ${v.errors.join('\n  ')}`, { errors: v.errors });
  const meta = stampCheckpoint(ctx, { ...flags, ended: true });
  const snap = createSnapshot(ctx, 'finalize', { checkpoint: meta.id });
  const sid = currentSessionId(flags);
  if (sid && readSessions(ctx).some((s) => s.id === sid)) cmdSession(ctx, { quiet: true, session: sid }, ['release']);
  let committed = null; const notes = [...v.warnings];
  if (cfg.git === 'checkpoint' || cfg.git === 'session') {
    ctx.detected = detectData(ctx).types;
    const st = gitState({ ...ctx, cache: {} }), files = st.entries.filter((e) => isMemoryPath(e.path)).map((e) => e.path);
    if (files.length) committed = safeCommit({ ...ctx, cache: {} }, cfg, files, flags.m || 'chore(ai-switch): checkpoint');
  } else notes.push(`git mode '${cfg.git}': nothing committed. Commit PROGRESS.md and .ai-switch/ yourself if the user wants the checkpoint in history.`);
  emit(flags, { checkpoint: meta, snapshot: snap.id, committed, warnings: notes }, [`finalized checkpoint ${meta.id} (clean stop), snapshot ${snap.id}`, committed ? `committed ${committed.commit} (${committed.files.length} memory file(s)); not pushed` : 'not committed', ...notes.map((n) => `note: ${n}`)].join('\n'));
}
