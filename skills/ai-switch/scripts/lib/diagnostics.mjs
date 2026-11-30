// doctor (read-only), gc (dry-run by default, local state only), optional hooks (never write memory or commit).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { EXIT, Fail, MEM, SKILL_DIR, VERSION, emit, exists, nowIso, readText } from './util.mjs';
import { checkpointDrift, git, gitState } from './git.mjs';
import { detectMode, readConfig, readMeta } from './core.mjs';
import { ensureLocal, staleLock } from './fsafe.mjs';
import { annotate, readVerify } from './verify.mjs';
import { readSessions } from './tasks.mjs';
import { validateData } from './admin.mjs';
import { buildContext } from './context.mjs';
import { memoryFiles } from './recovery.mjs';

export function cmdDoctor(ctx, flags) {
  const checks = [], add = (id, status, detail, fix) => checks.push({ id, status, detail, ...(fix ? { fix } : {}) });
  const major = +process.versions.node.split('.')[0];
  add('node', major >= 18 ? 'ok' : 'fail', `Node ${process.versions.node}`, major >= 18 ? null : 'install Node 18 or newer');
  const gv = spawnSync('git', ['--version'], { encoding: 'utf8' });
  add('git', gv.status === 0 ? 'ok' : (ctx.git ? 'fail' : 'warn'), gv.status === 0 ? gv.stdout.trim() : 'git not found', gv.status === 0 ? null : 'install git (needed for freshness and commits)');
  add('repository', ctx.git ? 'ok' : 'warn', ctx.git ? 'git repository' : 'not a git repository: freshness is unknown, commits unavailable', ctx.git ? null : 'git init');
  let cfg; try { cfg = readConfig(ctx); add('config', 'ok', `git=${cfg.git} security=${cfg.security} budget=${cfg.budget}`); } catch (e) { add('config', 'fail', e.message, 'fix or delete .ai-switch/config.json'); }
  const m = readMeta(ctx.root);
  add('checkpoint', m.state === 'ok' ? 'ok' : m.state === 'corrupt' ? 'fail' : 'warn', `PROGRESS.md: ${m.state}`, m.state === 'corrupt' ? 'run ai-switch-recover' : m.state === 'missing' ? 'nothing saved yet (fine for a new project)' : m.state === 'unmarked' ? 'legacy 1.x file; works as-is' : null);
  if (m.state === 'ok' && ctx.git) { const d = checkpointDrift(ctx, m.meta); add('freshness', d ? 'warn' : 'ok', d ? `checkpoint stale (${d})` : 'checkpoint matches current source', d ? 'ai-switch-start verifies claims; ai-switch-sync refreshes' : null); if (!m.meta.ended) add('clean-stop', 'warn', 'last session did not stop cleanly', 'ai-switch-recover'); }
  const v = validateData(ctx);
  add('memory', v.ok ? 'ok' : 'fail', v.ok ? `valid${v.warnings.length ? `, ${v.warnings.length} warning(s)` : ''}` : v.errors.join('; '), v.ok ? null : 'fix the listed errors, then run validate');
  try { const rows = annotate(ctx, readVerify(ctx)); const s = rows.filter((r) => r.freshness === 'stale').length; add('verification', s ? 'warn' : 'ok', `${rows.length} record(s), ${s} stale`, s ? 're-run stale verifications before claiming "verified"' : null); } catch (e) { add('verification', 'fail', e.message, 'restore .ai-switch/VERIFY.json from git history'); }
  const st = gitState(ctx);
  if (st.mergeState) add('git-operation', 'warn', `${st.mergeState} in progress`, 'finish or abort it yourself');
  if (st.detached) add('detached-head', 'warn', 'detached HEAD', 'check out a branch before committing');
  if (ctx.git && exists(path.join(st.gitDir, 'index.lock'))) add('index-lock', 'warn', '.git/index.lock exists', 'if no git process runs, remove it yourself');
  const lock = staleLock(ctx); if (lock) add('ai-switch-lock', lock.ageSec > 30 ? 'warn' : 'ok', `lock ${lock.ageSec}s old`, lock.ageSec > 30 ? 'expires automatically after 30s' : null);
  const local = path.join(ctx.root, MEM, 'local');
  if (exists(local) && ctx.git) { const r = spawnSync('git', ['check-ignore', '-q', `${MEM}/local/x`], { cwd: ctx.root, env: { ...process.env, GIT_LITERAL_PATHSPECS: '0' } }); add('local-ignored', r.status === 0 ? 'ok' : 'fail', r.status === 0 ? '.ai-switch/local is git-ignored' : '.ai-switch/local is NOT ignored (machine-local data could be committed)', r.status === 0 ? null : 'restore .ai-switch/local/.gitignore containing "*"'); }
  const stale = readSessions(ctx).filter((s) => s.stale); if (stale.length) add('sessions', 'warn', `${stale.length} stale session(s)`, 'session release <id> or gc --apply');
  const links = memoryFiles(ctx.root).filter((f) => { try { return fs.lstatSync(path.join(ctx.root, f)).isSymbolicLink(); } catch { return false; } }); if (links.length) add('symlinks', 'fail', `symlinked memory file(s): ${links.join(', ')}`, 'replace with regular files');
  try { const t = fs.readFileSync(path.join(ctx.root, 'PROGRESS.md'), 'utf8'); if (t.includes('\r\n') && (ctx.git && (git(ctx.root, ['config', '--get', 'core.autocrlf'], { allowFail: true }) || '').trim() === '')) add('line-endings', 'ok', 'CRLF memory file (handled)'); } catch { /* none */ }
  if (!exists(path.join(SKILL_DIR, 'SKILL.md'))) add('install', 'warn', 'helper is not running from an installed skill folder');
  if (m.state !== 'missing') { try { const c = buildContext(ctx, { budget: 'extended' }); add('context-size', c.data.overflow ? 'warn' : 'ok', `~${c.data.estimatedTokens} tokens at the extended budget`, c.data.overflow ? 'run ai-switch-compact' : null); } catch (e) { add('context-size', 'warn', e.message); } }
  const bad = checks.filter((c) => c.status === 'fail').length, warn = checks.filter((c) => c.status === 'warn').length;
  emit(flags, { version: VERSION, ok: !bad, failures: bad, warnings: warn, checks }, [`ai-switch ${VERSION} doctor: ${bad} failure(s), ${warn} warning(s)`, ...checks.map((c) => `${c.status === 'ok' ? 'ok  ' : c.status === 'warn' ? 'warn' : 'FAIL'} ${c.id}: ${c.detail}${c.fix ? `  -> ${c.fix}` : ''}`)].join('\n'));
  if (bad) process.exitCode = EXIT.INVALID;
}

// gc: only machine-local state under .ai-switch/local and orphaned temp files. Never touches tracked memory.
export function cmdGc(ctx, flags) {
  const cfg = readConfig(ctx), apply = !!flags.apply, local = path.join(ctx.root, MEM, 'local'), plan = [];
  const day = 864e5, old = (p, days) => { try { return Date.now() - fs.statSync(p).mtimeMs > days * day; } catch { return false; } };
  const list = (d) => (exists(d) ? fs.readdirSync(d).sort().map((n) => path.join(d, n)) : []);
  for (const f of list(path.join(local, 'logs'))) if (old(f, cfg.logDays)) plan.push({ path: f, why: `log older than ${cfg.logDays}d` });
  const snaps = list(path.join(local, 'snapshots'));
  snaps.forEach((s, i) => { if (snaps.length - i > cfg.snapshotKeep || (old(s, cfg.snapshotDays) && snaps.length - i > 3)) plan.push({ path: s, why: 'snapshot beyond retention (keeps newest ' + cfg.snapshotKeep + ', min 3)' }); });
  for (const s of readSessions(ctx).filter((x) => x.state === 'released' || (x.stale && old(path.join(local, 'sessions', `${x.id}.json`), 7)))) plan.push({ path: path.join(local, 'sessions', `${s.id}.json`), why: s.state === 'released' ? 'released session' : 'stale session' });
  const walk = (d) => { if (!exists(d)) return; for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === 'local') continue; const p = path.join(d, e.name); e.isDirectory() ? walk(p) : e.name.startsWith('.tmp-') && old(p, 1 / 24) && plan.push({ path: p, why: 'orphaned temp file (>1h)' }); } };
  walk(path.join(ctx.root, MEM));
  const hp = path.join(local, 'history.jsonl');
  if (exists(hp)) { const lines = readText(hp).split('\n').filter(Boolean); if (lines.length > 500) plan.push({ path: hp, why: 'trim journal to last 500 entries', trim: true, keep: lines.slice(-500) }); }
  let size = 0; const sz = (p) => { try { const s = fs.statSync(p); if (s.isDirectory()) for (const n of fs.readdirSync(p)) sz(path.join(p, n)); else size += s.size; } catch { /* gone */ } }; sz(local);
  const rows = plan.map((p) => ({ path: path.relative(ctx.root, p.path).split(path.sep).join('/'), why: p.why }));
  if (apply) for (const p of plan) { if (!path.resolve(p.path).startsWith(path.resolve(ctx.root, MEM) + path.sep)) continue; if (p.trim) fs.writeFileSync(p.path, p.keep.join('\n') + '\n'); else fs.rmSync(p.path, { recursive: true, force: true }); }
  const note = size > cfg.maxLocalMB * 1048576 ? `local state is ${(size / 1048576).toFixed(1)}MB (> ${cfg.maxLocalMB}MB limit): lower snapshotKeep/logDays` : null;
  emit(flags, { applied: apply, removed: rows, localBytes: size, note }, [`${apply ? 'removed' : 'would remove (dry run; pass --apply)'} ${rows.length} item(s) of machine-local state:`, ...rows.map((r) => `  ${r.path}  (${r.why})`), ...(note ? [`warning: ${note}`] : []), 'Tracked memory files (PROGRESS.md, STATE/CONSTRAINTS/DECISIONS, tasks, archive) are never touched.'].join('\n'));
}

// ---- optional hooks (opt-in; the helper never edits any agent configuration) ----
// Shapes follow each agent's official hook docs as researched for 2.1 (docs/COMPATIBILITY.md). Not exercised in a live agent here.
const HOOK_TARGETS = ['claude', 'codex', 'gemini', 'cursor'];
function snippet(agent, script) {
  const cmd = (ev) => `node "${script}" hook ${ev} --target ${agent}`;
  if (agent === 'claude') { const h = (ev) => ({ hooks: [{ type: 'command', command: 'node', args: [script, 'hook', ev, '--target', 'claude'] }] }); // exec form: no shell quoting problems on Windows
    return { file: '.claude/settings.local.json (or settings.json)', json: { hooks: { SessionStart: [h('session-start')], PreCompact: [h('pre-compact')], Stop: [h('stop')] } } }; }
  if (agent === 'codex') { const h = (ev) => ({ hooks: [{ type: 'command', command: cmd(ev), timeout: 30 }] });
    return { file: '.codex/hooks.json (or $CODEX_HOME/hooks.json); review and trust it with /hooks', json: { hooks: { SessionStart: [h('session-start')], PreCompact: [h('pre-compact')], Stop: [h('stop')] } } }; }
  if (agent === 'gemini') return { file: '.gemini/settings.json ("hooks" key)', json: { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: cmd('session-start') }] }] } } };
  return { file: '.cursor/hooks.json', json: { version: 1, hooks: { sessionStart: [{ command: cmd('session-start') }] } } };
}
export function cmdHooks(ctx, flags, pos) {
  const agent = pos[1] || 'claude';
  if (pos[0] !== 'print') throw new Fail(EXIT.USAGE, `usage: hooks print [${HOOK_TARGETS.join('|')}]   (prints a snippet for YOU to merge; nothing is written)`);
  if (!HOOK_TARGETS.includes(agent)) return emit(flags, { agent, supported: false }, `No verified hook integration for '${agent}' is shipped. Use the skills (ai-switch-start / ai-switch-stop) instead; hooks are optional for every agent.`);
  const { file, json } = snippet(agent, path.join(SKILL_DIR, 'scripts', 'ai-switch.mjs').split(path.sep).join('/'));
  emit(flags, json, `# ${agent}: merge into ${file} yourself; keep any hooks you already have.\n# Hooks are read-only/advisory: they never write memory, commit, or push. Verify in your agent before relying on them.\n${JSON.stringify(json, null, 2)}`);
}
function sessionStartOutput(target, md) {
  if (target === 'gemini') return JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: md } });
  if (target === 'cursor') return JSON.stringify({ additional_context: md });
  return md; // claude / codex: plain stdout on exit 0 becomes context for SessionStart
}
export function cmdHook(ctx, flags, pos) {
  const ev = pos[0], cfg = readConfig(ctx);
  try {
    if (ev === 'session-start') { if (exists(path.join(ctx.root, 'PROGRESS.md'))) process.stdout.write(sessionStartOutput(flags.target, buildContext(ctx, { budget: 'minimal' }).md.slice(0, 9000))); return; }
    if (ev === 'stop' || ev === 'pre-compact') {
      const sp = path.join(ctx.root, MEM, 'local', 'hook-state.json');
      let s = {}; try { s = JSON.parse(readText(sp)); } catch { /* none */ }
      if (Date.now() - (s[ev] || 0) < cfg.hookMinIntervalSec * 1000) return;
      const m = readMeta(ctx.root), st = gitState(ctx), dirty = st.entries.some((e) => !e.path.startsWith(MEM) && e.path !== 'PROGRESS.md');
      const d = m.state === 'ok' && ctx.git ? checkpointDrift(ctx, m.meta) : null;
      if (dirty && (m.state !== 'ok' || d)) process.stderr.write(`ai-switch: checkpoint ${m.state !== 'ok' ? m.state : `stale (${d})`} and there are uncommitted changes; run ai-switch-sync or ai-switch-stop before ending the session.\n`);
      s[ev] = Date.now(); ensureLocal(ctx.root); fs.writeFileSync(sp, JSON.stringify(s));
    }
  } catch { /* hooks must never break the agent */ }
}
