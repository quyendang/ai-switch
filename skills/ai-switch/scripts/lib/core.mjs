// Config, checkpoint metadata, mode detection, history journal.
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_CFG, EXIT, Fail, META_RE, MEM, exists, nowIso, readText, sha } from './util.mjs';
import { ensureLocal, writeAtomic } from './fsafe.mjs';

export function readConfig(ctx) {
  if (ctx.cache.cfg) return ctx.cache.cfg;
  const p = path.join(ctx.root, MEM, 'config.json');
  let cfg = { ...DEFAULT_CFG, exists: false };
  if (exists(p)) {
    try { cfg = { ...DEFAULT_CFG, ...JSON.parse(readText(p)), exists: true }; }
    catch { throw new Fail(EXIT.CORRUPT, `${MEM}/config.json is not valid JSON; fix or delete it (nothing else is affected)`); }
  }
  // repo-level config.json is untrusted repository content: coerce every field to a safe value instead of trusting its type
  if (!Array.isArray(cfg.scanAllow) || cfg.scanAllow.some((x) => typeof x !== 'string')) cfg.scanAllow = [];
  if (!['manual', 'checkpoint', 'session', 'off'].includes(cfg.git)) cfg.git = 'manual';
  if (!['standard', 'strict'].includes(cfg.security)) cfg.security = 'standard';
  if (!['minimal', 'standard', 'extended'].includes(cfg.budget)) cfg.budget = 'standard';
  for (const k of ['staleHours', 'maxFileMB', 'snapshotKeep', 'snapshotDays', 'logDays', 'maxLocalMB', 'hookMinIntervalSec']) if (!Number.isFinite(cfg[k]) || cfg[k] < 0) cfg[k] = DEFAULT_CFG[k];
  if (cfg.schema > 2) throw new Fail(EXIT.INVALID, `config schema ${cfg.schema} is newer than this helper understands; upgrade ai-switch`, { class: 'blocked', suggest: ['tell the user to update ai-switch (node install.mjs <claude|agents|...>)'] });
  return (ctx.cache.cfg = cfg);
}

// Mode is explicit config first; otherwise decided by the layered memory files — NOT by the mere existence of
// .ai-switch/ (verification logs, sessions, snapshots and config live there in Lite mode too).
export function detectMode(ctx) {
  const cfg = readConfig(ctx);
  if (cfg.mode) return { mode: cfg.mode, source: 'config' };
  if (['STATE.md', 'CONSTRAINTS.md', 'DECISIONS.md', 'tasks'].some((f) => exists(path.join(ctx.root, MEM, f)))) return { mode: 'advanced', source: 'layered-files' };
  if (exists(path.join(ctx.root, 'PROGRESS.md'))) return { mode: 'lite', source: 'default' };
  return { mode: 'none', source: 'default' };
}

// A baseline ever reaches git argv, so it must look like a bare object id (never an option such as --output=…).
export const validBaseline = (b) => b === null || b === undefined || (typeof b === 'string' && /^[0-9a-f]{7,64}$/.test(b));
export function readMeta(root) {
  const p = path.join(root, 'PROGRESS.md');
  if (!exists(p)) return { state: 'missing' };
  const text = readText(p);
  const m = META_RE.exec(text);
  if (!m) return { state: text.includes('ai-switch:meta') ? 'corrupt' : 'unmarked', text };
  try {
    const meta = JSON.parse(m[1]);
    if (meta.schema !== 2 || typeof meta.updated !== 'string' || !validBaseline(meta.baseline)) throw new Error('bad');
    return { state: 'ok', meta, text };
  } catch { return { state: 'corrupt', text }; }
}

// Append-only local journal of checkpoints/snapshots (machine-local; trimmed by `gc`).
export function journal(ctx, entry) {
  try { fs.appendFileSync(path.join(ensureLocal(ctx.root), 'history.jsonl'), JSON.stringify({ at: nowIso(), ...entry }) + '\n'); } catch { /* journal is best-effort */ }
}
export function readJournal(root) {
  const p = path.join(root, MEM, 'local', 'history.jsonl');
  if (!exists(p)) return [];
  return readText(p).split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}
export const checkpointId = (meta) => sha(`${meta.updated}|${meta.session || ''}|${meta.fingerprint || ''}`, 10);
export { writeAtomic };
