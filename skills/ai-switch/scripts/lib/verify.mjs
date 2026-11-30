// Verification records. Three independent axes: provenance (how we know), result (what happened),
// freshness (is it still about the current source). A command string alone is never proof.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { MAX_RETRIES, recoverable, EXIT, Fail, MEM, PROVENANCE, VERIFY_KINDS, VERIFY_RESULTS, emit, exists, nowIso, norm, readText, sha } from './util.mjs';
import { ensureLocal, writeAtomic, readSnapshot } from './fsafe.mjs';
import { gitState, srcFingerprint } from './git.mjs';
import { redact } from './security.mjs';

const RISKY = /\b(deploy|publish|release|push|apply|rollout)\b|--prod\b|\bnpm\s+publish\b|\bdocker\s+push\b|\bsupabase\s+db\s+(push|reset)\b|\bfirebase\s+deploy\b|\bterraform\s+(apply|destroy)\b|\brm\s+-rf\b|\bdrop\s+(table|database)\b|\bmigrate\b[^\n]*\bprod/i;

export function readVerify(ctx) {
  const snap = readSnapshot(ctx.root, `${MEM}/VERIFY.json`);
  if (!snap.exists) return { schema: 2, records: [], hash: 'none' };
  try { const v = JSON.parse(snap.content); if (!Array.isArray(v.records)) throw new Error(); return { ...v, records: v.records.filter((r) => r && typeof r === 'object' && !Array.isArray(r)), hash: snap.hash }; }
  catch { throw new Fail(EXIT.CORRUPT, `${MEM}/VERIFY.json is corrupt; restore it from git history or move it aside and start a new one`); }
}
const writeVerify = (ctx, v, expectHash) => { const { hash, ...clean } = v; writeAtomic(ctx, `${MEM}/VERIFY.json`, JSON.stringify(clean, null, 2), { expectHash }); };

// 2.0 records had no provenance/freshness axes: infer conservatively, never upgrade a claim into evidence.
export function normalize(r) {
  const n = { ...r };
  n.provenance = r.provenance || (r.evidence && String(r.evidence).startsWith(`${MEM}/local/logs/`) ? 'executed' : r.kind === 'manual' ? 'manual' : 'claimed');
  n.result = r.result === 'not-run' ? 'not-tested' : r.result;
  return n;
}
export function freshness(ctx, rec) {
  if (!ctx.git) return { freshness: 'unknown', reason: 'not a git repository' };
  if (rec.fpv !== 2) return { freshness: 'unknown', reason: 'recorded by an older version (no content fingerprint)' };
  return srcFingerprint(ctx, rec.scopePaths || null) === rec.fingerprint ? { freshness: 'current', reason: null } : { freshness: 'stale', reason: 'source changed since this record' };
}
// Executed records name a machine-local log and its hash. A log that exists but differs is flagged (absent = other machine / gc'd).
function logIntegrity(ctx, r) {
  if (r.provenance !== 'executed' || !r.logSha || typeof r.evidence !== 'string') return 'n/a';
  const m = /(\.ai-switch\/local\/logs\/V-\d+\.log)/.exec(r.evidence);
  if (!m) return 'n/a';
  try { return sha(fs.readFileSync(path.join(ctx.root, m[1]), 'utf8'), 64) === r.logSha ? 'ok' : 'mismatch'; } catch { return 'absent'; }
}
export const annotate = (ctx, v) => v.records.map((r) => { const n = normalize(r); return { ...n, ...freshness(ctx, n), logIntegrity: logIntegrity(ctx, n) }; });

// Scope for --paths: repo-relative files/dirs that exist. '.' = whole repo. No '..', absolute paths, globs or newlines
// (a scope that matches nothing would make a record look "current" forever).
export function normScope(ctx, raw) {
  if (!raw) return null;
  const out = [];
  for (const p of raw) {
    if (path.isAbsolute(p) || /^[A-Za-z]:/.test(p)) throw new Fail(EXIT.REFUSED, `--paths entry not allowed (absolute path): ${p}`);
    if (/[*?[\]\n\r\0]/.test(p)) throw recoverable(EXIT.REFUSED, `--paths entry not allowed (glob or control char): ${p}`, ['list literal files or directories, e.g. --paths src/,test/', 'use --paths . for the whole repository']);
    const n = norm(path.normalize(p)).replace(/\/+$/, '');
    if (n === '.' || n === '') return null;
    if (n === '..' || n.startsWith('../') || n.split('/').includes('..')) throw new Fail(EXIT.REFUSED, `--paths entry escapes the repository: ${p}`);
    if (!exists(path.join(ctx.root, n))) throw recoverable(EXIT.USAGE, `--paths entry does not exist: ${p} (a scope that matches nothing would never go stale)`, ['check the spelling (paths are relative to the repo root)', 'or use --paths . for the whole repository']);
    out.push(n);
  }
  return out.length ? out : null;
}

const csv = (s) => (s ? String(s).split(',').map((x) => x.trim()).filter(Boolean) : null);
// Retries on a lost compare-and-swap (another writer appended first): the id is recomputed each attempt, so nothing is overwritten.
function appendRecord(ctx, flags, partial) {
  const scopePaths = normScope(ctx, csv(flags.paths));
  const kind = flags.kind || 'other';
  if (!VERIFY_KINDS.includes(kind)) throw new Fail(EXIT.USAGE, `--kind must be one of ${VERIFY_KINDS.join('|')}`);
  const fingerprint = flags._fp !== undefined ? flags._fp : srcFingerprint(ctx, scopePaths); // `run` passes the PRE-execution fingerprint
  for (let attempt = 0; ; attempt++) {
    const v = readVerify(ctx);
    const id = 'V-' + (v.records.reduce((m, r) => Math.max(m, +(String(r.id).replace('V-', '')) || 0), 0) + 1);
    const rec = { id, taskId: flags.task || null, criteria: csv(flags.criteria) || [], kind, cwd: '.', scopeNote: flags.scope || '', scopePaths, env: flags.env || `node ${process.version} ${process.platform}`, timestamp: nowIso(), revision: gitState(ctx).head, fingerprint, fpv: 2, ...(typeof partial === 'function' ? partial(id) : partial) };
    for (const k of ['command', 'evidence', 'scopeNote']) if (typeof rec[k] === 'string') rec[k] = redact(rec[k]).replace(/[\r\n]+/g, ' '); // a secret typed into a command line must not land in shared memory
    v.records.push(rec);
    try { writeVerify(ctx, v, v.hash); return rec; } catch (e) { if (!(e instanceof Fail) || e.code !== EXIT.CONFLICT || attempt >= MAX_RETRIES) throw e; }
  }
}

export function cmdVerify(ctx, flags, pos, rest) {
  const op = pos[0] || 'status';
  if (op === 'status' || op === 'list') {
    const rows = annotate(ctx, readVerify(ctx)).filter((r) => !flags.task || r.taskId === flags.task);
    return emit(flags, rows, rows.length ? rows.map((r) => `${r.id} ${r.kind}/${r.provenance}: ${r.result} [${r.freshness}]${r.taskId ? ' task=' + r.taskId : ''} — ${r.command || r.scopeNote || ''}`).join('\n') : 'no verification records (everything is "not tested")');
  }
  let rec;
  if (op === 'add' || op === 'import') {
    if (!VERIFY_RESULTS.includes(flags.result)) throw new Fail(EXIT.USAGE, `--result must be one of ${VERIFY_RESULTS.join('|')}`);
    const provenance = op === 'import' ? 'imported' : (flags.provenance || (flags.kind === 'manual' ? 'manual' : 'claimed'));
    if (!PROVENANCE.includes(provenance) || provenance === 'executed') throw new Fail(EXIT.USAGE, 'add/import cannot create "executed" records; use `verify run`. provenance: manual|imported|claimed');
    if (op === 'import' && !flags.source) throw recoverable(EXIT.NO_EVIDENCE, 'import needs --source (e.g. the CI run URL or report name)', ['add --source <CI run URL or report name>']);
    if (flags.result === 'pass' && !flags.evidence && !flags.source && !flags.cmd) throw new Fail(EXIT.NO_EVIDENCE, 'a passing record needs --cmd, --evidence (what you observed) or --source; without evidence it is not recorded as a pass', { class: 'recoverable', suggest: ['actually run it: verify run --kind test -- <cmd>', 'or record what you observed: --evidence "..."', 'or record honestly: --result not-tested / unavailable'] });
    rec = appendRecord(ctx, flags, { provenance, result: flags.result, command: flags.cmd || null, exitCode: flags.exit != null ? +flags.exit : null, evidence: flags.evidence || flags.source || null, durationMs: null });
  } else if (op === 'run') {
    if (!rest.length) throw new Fail(EXIT.USAGE, 'usage: verify run --kind K [--task T --criteria AC-1 --paths src/,test/ --timeout SEC] -- <command> [args]');
    const line = rest.join(' ');
    if (RISKY.test(line) && !flags['allow-risky']) throw new Fail(EXIT.REFUSED, `'${line}' looks like a deploy/publish/destructive command. Verification must not touch production. Pass --allow-risky only if the user explicitly authorized exactly this.`);
    const winShell = process.platform === 'win32' && /^(npm|npx|yarn|pnpm|bun|bunx|gradlew?|mvnw?|tsc|eslint|prettier|vitest|jest|mocha|cypress|playwright)(\.cmd|\.bat)?$/i.test(rest[0]);
    normScope(ctx, csv(flags.paths)); // fail on a bad scope BEFORE running anything
    const fpBefore = srcFingerprint(ctx, normScope(ctx, csv(flags.paths)));
    const t0 = Date.now();
    const r = spawnSync(rest[0], rest.slice(1), { cwd: ctx.root, encoding: 'utf8', shell: winShell, maxBuffer: 16 * 1024 * 1024, timeout: (+flags.timeout || 600) * 1000, killSignal: 'SIGKILL' });
    const out = redact(`${r.stdout || ''}${r.stderr || ''}`);
    const durationMs = Date.now() - t0;
    const missing = (r.error && r.error.code === 'ENOENT') || r.status === 127 || (process.platform === 'win32' && r.status !== 0 && /is not recognized as an internal or external command|cannot find the (?:file|path)/i.test(out));
    const timedOut = !!(r.error && r.error.code === 'ETIMEDOUT') || r.signal === 'SIGKILL';
    const shown = [path.isAbsolute(rest[0]) ? path.basename(rest[0]) : rest[0], ...rest.slice(1)].join(' ');
    const logBody = out.slice(-65536), logSha = sha(logBody, 64);
    rec = appendRecord(ctx, { ...flags, _fp: fpBefore }, (id) => {
      const logRel = `${MEM}/local/logs/${id}.log`;
      return { provenance: 'executed', result: missing ? 'unavailable' : r.status === 0 ? 'pass' : 'fail', command: shown, exitCode: r.status, timedOut, logSha, evidence: missing ? 'command not found' : timedOut ? `timed out after ${flags.timeout || 600}s; ${logRel}` : `${logRel} (machine-local, not committed)`, durationMs };
    });
    // The log is written only AFTER the record won its id, so a lost race can never attach the wrong log to a record.
    ensureLocal(ctx.root); fs.mkdirSync(path.join(ctx.root, MEM, 'local', 'logs'), { recursive: true });
    fs.writeFileSync(path.join(ctx.root, MEM, 'local', 'logs', `${rec.id}.log`), logBody); // bounded, redacted, machine-local; never injected into context
    if (!flags.json) process.stdout.write(out.split('\n').slice(-12).join('\n') + '\n');
  } else throw new Fail(EXIT.USAGE, 'usage: verify status | add | import | run');
  emit(flags, rec, `recorded ${rec.id}: ${rec.kind}/${rec.provenance} ${rec.result}${rec.exitCode != null ? ` (exit ${rec.exitCode})` : ''}. Freshness is recomputed from source content each time.`);
}

// May `task` be marked verified using these records? Evidence must be about THIS task, really obtained,
// passing, current, and cover every acceptance-criterion id the task defines.
export function taskEvidence(ctx, task, ids) {
  const all = annotate(ctx, readVerify(ctx));
  const chosen = ids.map((i) => all.find((r) => r.id === i));
  const problems = [];
  ids.forEach((i, k) => {
    const r = chosen[k];
    if (!r) return problems.push(`${i}: no such record`);
    if (r.taskId !== task.id) problems.push(`${i}: belongs to ${r.taskId || 'no task'}, not ${task.id}`);
    if (r.provenance === 'claimed') problems.push(`${i}: provenance is 'claimed' (no execution or manual evidence)`);
    if (r.result !== 'pass') problems.push(`${i}: result is '${r.result}'`);
    if (r.logIntegrity === 'mismatch') problems.push(`${i}: its machine-local log no longer matches the recorded hash`);
    if (r.freshness !== 'current') problems.push(`${i}: freshness is '${r.freshness}' (${r.reason})`);
  });
  const covered = new Set(chosen.filter(Boolean).flatMap((r) => r.criteria || []));
  const missing = task.criteria.filter((c) => !covered.has(c));
  if (missing.length) problems.push(`acceptance criteria not covered: ${missing.join(', ')}`);
  if (!ids.length) problems.push('pass --verify V-n[,V-m] (records for this task)');
  return problems;
}
