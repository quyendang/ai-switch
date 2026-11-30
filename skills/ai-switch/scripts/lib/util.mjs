// Shared constants and tiny helpers. Standard library only.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION = '2.1.0';
export const MEM = '.ai-switch';
export const HERE = path.dirname(fileURLToPath(import.meta.url)); // .../ai-switch/scripts/lib
export const TPL_DIR = path.join(HERE, '..', '..', 'assets', 'templates');
export const SKILL_DIR = path.join(HERE, '..', '..');
export const EXIT = { OK: 0, USAGE: 1, NO_ROOT: 2, REFUSED: 3, NO_EVIDENCE: 4, CONFLICT: 5, SECRETS: 6, INVALID: 7, CORRUPT: 8, PARTIAL: 9 };
const EXIT_NAMES = Object.fromEntries(Object.entries(EXIT).map(([k, v]) => [v, k]));
// Error classes (self-healing contract; the exit code alone does NOT decide whether to stop):
//   recoverable — a correctable mistake (bad argument/path, failed validation): apply `suggest`, retry at most TWICE.
//   reconcile   — hash conflict: re-read, merge the other change into your content, write again (max twice). Never bypass the check.
//   critical    — security, authorization, ownership or data-loss risk: STOP, report to the user, do not work around it.
//   blocked     — the environment needs a user decision (e.g. no git repository).
//   partial     — exit 9: the checkpoint is valid but some optional steps failed (see `failed`).
export const MAX_RETRIES = 2;
const DEFAULT_CLASS = { 1: 'recoverable', 2: 'blocked', 3: 'critical', 4: 'recoverable', 5: 'reconcile', 6: 'critical', 7: 'recoverable', 8: 'critical', 9: 'partial' };
export class Fail extends Error {
  // data may carry: class (override), suggest (string[]), valid (string[]) — plus any structured detail.
  constructor(code, msg, data) { super(msg); this.code = code; this.data = data; }
  get class() { return (this.data && this.data.class) || DEFAULT_CLASS[this.code] || 'critical'; }
  get suggest() { return (this.data && this.data.suggest) || []; }
}
export const recoverable = (code, msg, suggest, extra) => new Fail(code, msg, { class: 'recoverable', suggest, ...extra });
export const critical = (code, msg, suggest) => new Fail(code, msg, { class: 'critical', ...(suggest ? { suggest } : {}) });
// Nearest candidates by edit distance (for "did you mean").
export function closest(x, list, n = 3) {
  const d = (a, b) => { const m = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]); for (let j = 1; j <= b.length; j++) m[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return m[a.length][b.length]; };
  return [...list].map((c) => [c, d(x.toLowerCase(), c.toLowerCase())]).filter(([c, k]) => k <= Math.max(2, Math.floor(c.length / 3)) || c.includes(x) || x.includes(c)).sort((a, b) => a[1] - b[1]).slice(0, n).map(([c]) => c);
}
// Run an idempotent, re-derived operation again after a lost compare-and-swap (the op must re-read its inputs each attempt).
export function retryReconcile(fn, max = MAX_RETRIES) {
  for (let i = 0; ; i++) { try { return fn(); } catch (e) { if (!(e instanceof Fail) || e.code !== EXIT.CONFLICT || e.class !== 'reconcile' || i >= max) throw e; } }
}
export const STATUSES = ['not-started', 'partial', 'implemented', 'verified', 'failed', 'blocked', 'not-tested', 'cancelled'];
export const VERIFY_KINDS = ['build', 'test', 'lint', 'typecheck', 'runtime', 'manual', 'other'];
export const VERIFY_RESULTS = ['pass', 'fail', 'partial', 'unavailable', 'not-tested'];
export const PROVENANCE = ['executed', 'manual', 'imported', 'claimed'];
export const BUDGETS = { minimal: 1000, standard: 3000, extended: 6000 };
export const DEFAULT_CFG = { schema: 2, mode: null, git: 'manual', security: 'standard', budget: 'standard', staleHours: 24, maxFileMB: 5, scanAllow: [], snapshotKeep: 20, snapshotDays: 30, logDays: 14, maxLocalMB: 50, hookMinIntervalSec: 300 };

export const sha = (s, n = 64) => crypto.createHash('sha256').update(s).digest('hex').slice(0, n);
export const exists = (p) => fs.existsSync(p);
export const norm = (p) => p.split('\\').join('/');
export const isMemoryPath = (p) => p === 'PROGRESS.md' || p.startsWith(MEM + '/');
export const nowIso = () => new Date().toISOString();
export const readText = (p) => fs.readFileSync(p, 'utf8');
export const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Token ESTIMATE (never exact; no tokenizer is bundled). Rough per-class rates, +10% safety margin:
// ASCII prose ~4 chars/token, code/JSON-like ASCII ~3, CJK ~1 token/char, Vietnamese/accented Latin ~2.2 chars/token,
// other scripts ~1.3 chars/token. Real tokenizers differ by model; treat as ±30%.
export function estimateTokens(t) {
  let ascii = 0, punct = 0, cjk = 0, latinExt = 0, other = 0;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c < 128) { ascii++; if ((c >= 33 && c <= 47 && c !== 39 && c !== 46 && c !== 44) || (c >= 58 && c <= 64) || (c >= 91 && c <= 96 && c !== 95) || (c >= 123 && c <= 126)) punct++; }
    else if ((c >= 0x3040 && c <= 0x30ff) || (c >= 0x3400 && c <= 0x9fff) || (c >= 0xac00 && c <= 0xd7af) || (c >= 0xf900 && c <= 0xfaff)) cjk++;
    else if ((c >= 0xc0 && c <= 0x24f) || (c >= 0x1e00 && c <= 0x1eff)) latinExt++;
    else if (c >= 0xd800 && c <= 0xdfff) other += 0.5; // surrogate halves
    else other++;
  }
  const codey = ascii > 0 && punct / ascii > 0.12;
  return Math.ceil((ascii / (codey ? 3 : 4) + cjk + latinExt / 2.2 + other / 1.3) * 1.1);
}

// ---- argument parsing (strict: unknown flags and missing values are errors) ----
const BOOL_FLAGS = new Set(['json', 'apply', 'dry-run', 'rollback', 'force', 'ended', 'help', 'recovered', 'detail', 'shared', 'takeover', 'allow-risky', 'strict', 'all', 'minimal']);
const VALUE_FLAGS = new Set(['cwd', 'mode', 'to', 'agent', 'session', 'task', 'kind', 'scope', 'cmd', 'result', 'exit', 'evidence', 'level', 'budget', 'format', 'since', 'reason', 'limit', 'timeout', 'expect-hash', 'verify', 'provenance', 'criteria', 'paths', 'source', 'from', 'env', 'id', 'm', 'event', 'duration', 'target']);
export function parseArgs(argv) {
  const pos = [], flags = {}, rest = [];
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === '--') { rest.push(...argv.slice(i + 1)); break; }
    if (x === '-m') { if (argv[i + 1] === undefined) throw new Fail(EXIT.USAGE, 'flag -m needs a value'); flags.m = argv[++i]; continue; }
    if (!x.startsWith('--')) { pos.push(x); continue; }
    const eq = x.indexOf('='), name = x.slice(2, eq > 0 ? eq : undefined);
    if (BOOL_FLAGS.has(name)) { flags[name] = eq > 0 ? x.slice(eq + 1) !== 'false' : true; continue; }
    if (!VALUE_FLAGS.has(name)) { const near = closest(name, [...BOOL_FLAGS, ...VALUE_FLAGS]); throw recoverable(EXIT.USAGE, `unknown option --${name}`, near.length ? [`did you mean ${near.map((x) => '--' + x).join(' or ')}?`, 'run: help'] : ['run: help for the valid options']); }
    const v = eq > 0 ? x.slice(eq + 1) : argv[++i];
    if (v === undefined || (eq < 0 && v.startsWith('--'))) throw recoverable(EXIT.USAGE, `option --${name} needs a value`, [`pass --${name} VALUE (or --${name}=VALUE)`]);
    flags[name] = v;
  }
  return { pos, flags, rest };
}

export function emit(flags, data, text) {
  if (flags.quiet) return;
  process.stdout.write(flags.json ? JSON.stringify(data, null, 2) + '\n' : (text.endsWith('\n') ? text : text + '\n'));
}
export function errorPayload(e) {
  const { class: _c, suggest: _s, ...details } = e.data || {};
  return { ok: false, error: { code: e.code, name: EXIT_NAMES[e.code] || 'ERROR', class: e.class, ...(e.class === 'recoverable' || e.class === 'reconcile' ? { retry: { max: MAX_RETRIES } } : {}), message: e.message, ...(e.suggest.length ? { suggest: e.suggest } : {}), ...(Object.keys(details).length ? { details } : {}) } };
}

// ---- markdown helpers (headings are level-2 `## `) ----
export function sections(text) {
  const parts = text.replace(/\r\n/g, '\n').split(/^(?=## )/m);
  const pre = parts[0].startsWith('## ') ? '' : parts.shift();
  return { pre, secs: parts.map((raw) => ({ title: raw.split('\n')[0].replace(/^##\s*/, '').trim(), raw })) };
}
export const bodyOf = (s) => s.raw.split('\n').slice(1).join('\n').trim();
export function fields(raw) { const f = {}; for (const m of raw.matchAll(/^- ([A-Za-z_-]+):[ \t]*(.*)$/gm)) f[m[1]] = m[2].trim(); return f; }
export function entryBlocks(text) { const { pre, secs } = sections(text); return { pre, blocks: secs.map((s) => ({ ...s, id: (() => { const m = /^([CD])-?(\d+)\b/i.exec(s.title); return m ? `${m[1].toUpperCase()}-${m[2]}` : null; })(), f: fields(s.raw) })) }; }
// Values that end up on one line of a markdown/meta field: no newlines, no markup that could break out of it.
export const oneLine = (s, n = 80) => String(s ?? '').replace(/[\r\n\u2028\u2029\0]+/g, ' ').replace(/[`<>]/g, '').trim().slice(0, n);
export const META_RE = /<!--\s*ai-switch:meta\s+(\{.*?\})\s*-->/s;

export function assertNode() {
  const major = +process.versions.node.split('.')[0];
  if (major < 18) throw new Fail(EXIT.USAGE, `Node >= 18 is required (found ${process.versions.node})`);
}
