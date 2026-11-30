// Sessions (unique ids, per worktree, machine-local) and tasks (shared files with advisory ownership).
// Local locks do NOT coordinate separate machines; use Git worktrees/branches and normal Git merges for that.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EXIT, Fail, MEM, STATUSES, TPL_DIR, emit, exists, fields, nowIso, oneLine, readText } from './util.mjs';
import { ensureLocal, readSnapshot, withLock, writeAtomic } from './fsafe.mjs';
import { gitState } from './git.mjs';
import { detectMode, readConfig } from './core.mjs';
import { taskEvidence } from './verify.mjs';

const sdir = (ctx) => path.join(ctx.root, MEM, 'local', 'sessions');
const staleMs = (ctx) => readConfig(ctx).staleHours * 3600 * 1000;
export const sessionId = () => `s-${new Date().toISOString().slice(0, 16).replace(/\D/g, '')}-${crypto.randomBytes(6).toString('hex')}`;

export function readSessions(ctx) {
  if (!exists(sdir(ctx))) return [];
  return fs.readdirSync(sdir(ctx)).filter((f) => f.endsWith('.json')).map((f) => { try { return JSON.parse(readText(path.join(sdir(ctx), f))); } catch { return null; } }).filter(Boolean)
    .map((s) => ({ ...s, active: s.state === 'active' && Date.now() - Date.parse(s.lastActivity) < staleMs(ctx), stale: s.state === 'active' && Date.now() - Date.parse(s.lastActivity) >= staleMs(ctx) }));
}
export const currentSessionId = (flags) => flags.session || process.env.AI_SWITCH_SESSION || null;
const saveSession = (ctx, s) => { ensureLocal(ctx.root); fs.mkdirSync(sdir(ctx), { recursive: true }); const { active, stale, ...clean } = s; fs.writeFileSync(path.join(sdir(ctx), `${s.id}.json`), JSON.stringify(clean, null, 2)); };

export function cmdSession(ctx, flags, pos) {
  const op = pos[0] || 'list', st = gitState(ctx);
  const all = readSessions(ctx);
  const byId = (id) => { const s = all.find((x) => x.id === id); if (!s) throw new Fail(EXIT.NO_EVIDENCE, `no such session on this worktree: ${id || '(none given)'}`, { class: 'recoverable', valid: all.map((x) => x.id), suggest: all.length ? [`use one of: ${all.map((x) => x.id).join(', ')}`] : ['run: session start --agent NAME'] }); return s; };
  if (op === 'list') return emit(flags, all, all.length ? all.map((s) => `${s.id} ${s.agent} task=${s.taskId || '-'} ${s.state}${s.stale ? ' STALE' : ''} last=${s.lastActivity}`).join('\n') : 'no sessions on this worktree');
  if (op === 'start') {
    // check-and-create under the local lock, so two simultaneous `start`s cannot both see "no other session"
    const s = withLock(ctx, () => {
      const others = readSessions(ctx).filter((x) => x.active);
      if (others.length && !flags.shared) throw new Fail(EXIT.CONFLICT, `other active session(s) in this worktree: ${others.map((x) => `${x.id} (${x.agent})`).join(', ')}. Concurrent agents should use separate git worktrees. Use --shared to acknowledge the risk, or resume/release/takeover.`, { class: 'critical', suggest: ['STOP and tell the user: another agent is active here', 'use a separate git worktree, or ask the user before --shared'], active: others.map((x) => x.id) });
      const n = { id: sessionId(), agent: oneLine(flags.agent) || 'unknown', taskId: oneLine(flags.task) || null, branch: st.branch, worktree: st.worktree.id, created: nowIso(), lastActivity: nowIso(), state: 'active' };
      saveSession(ctx, n);
      return n;
    });
    return emit(flags, s, `session ${s.id} started (${s.agent}). Pass --session ${s.id} (or set AI_SWITCH_SESSION) to later commands.`);
  }
  const s = byId(flags.session || pos[1] || process.env.AI_SWITCH_SESSION || '');
  if (op === 'touch' || op === 'resume') {
    if (op === 'resume' && s.state === 'released') { s.state = 'active'; s.taskId = s.taskId; }
    s.lastActivity = nowIso(); saveSession(ctx, s); return emit(flags, s, `session ${s.id} ${op === 'resume' ? 'resumed' : 'touched'}`);
  }
  if (op === 'release' || op === 'end') {
    s.state = 'released'; s.lastActivity = nowIso(); saveSession(ctx, s);
    for (const t of tasksIn(ctx.root).filter((t) => t.f.owner === s.id)) setTaskFields(ctx, t, { owner: '', claimed_at: '' });
    return emit(flags, s, `session ${s.id} released (its task claims were released)`);
  }
  if (op === 'takeover') {
    const target = s; // the session being taken over
    if (!flags.agent) throw new Fail(EXIT.USAGE, 'takeover needs --agent NAME for the NEW session');
    if (target.active && !flags.force) throw new Fail(EXIT.CONFLICT, `${target.id} is still active (last activity ${target.lastActivity}). Takeover of a live session needs --force and the user's explicit OK.`, { class: 'critical', suggest: ['STOP and ask the user before taking over a live session'] });
    const mine = { id: sessionId(), agent: oneLine(flags.agent), taskId: target.taskId, branch: st.branch, worktree: st.worktree.id, created: nowIso(), lastActivity: nowIso(), state: 'active', tookOver: target.id };
    saveSession(ctx, mine); target.state = 'released'; saveSession(ctx, target);
    for (const t of tasksIn(ctx.root).filter((t) => t.f.owner === target.id)) setTaskFields(ctx, t, { owner: mine.id, claimed_at: nowIso(), previous_owner: target.id });
    return emit(flags, mine, `took over ${target.id} -> new session ${mine.id}; its tasks were reassigned`);
  }
  throw new Fail(EXIT.USAGE, 'usage: session list | start --agent A [--task T] | resume|touch|release ID | takeover ID --agent A [--force]');
}

export function tasksIn(root, sub = 'tasks') {
  const d = path.join(root, MEM, sub);
  if (!exists(d)) return [];
  return fs.readdirSync(d).filter((f) => /^TASK-\d+\.md$/.test(f) && fs.lstatSync(path.join(d, f)).isFile()).sort().map((f) => {
    const raw = readText(path.join(d, f));
    const ac = (raw.split(/^## Acceptance criteria/m)[1] || '').split(/^## /m)[0];
    return { id: f.replace('.md', ''), file: `${MEM}/${sub}/${f}`, title: (raw.match(/^# TASK-\d+:\s*(.*)$/m) || [])[1] || '', f: fields(raw), raw, criteria: [...ac.matchAll(/^[-*]\s*\[?(AC-\d+)\]?[:\s]/gm)].map((m) => m[1]) };
  });
}
function setTaskFields(ctx, task, patch) {
  let raw = readSnapshot(ctx.root, task.file);
  const hash = raw.hash; raw = raw.content;
  for (const [k, v] of Object.entries(patch)) { const val = oneLine(v, 200), re = new RegExp(`^- ${k}:.*$`, 'm'); raw = re.test(raw) ? raw.replace(re, () => `- ${k}: ${val}`) : raw.replace(/^(- status:.*)$/m, (m0) => `${m0}\n- ${k}: ${val}`); } // function replacers: '$&' etc. in a value stay literal
  writeAtomic(ctx, task.file, raw, { expectHash: hash });
}

export function cmdTask(ctx, flags, pos) {
  const [op, a, b] = pos;
  const st = gitState(ctx);
  if (op !== 'list' && detectMode(ctx).mode !== 'advanced') throw new Fail(EXIT.REFUSED, 'tasks are an Advanced Mode feature. Lite mode stays one file; upgrade with: migrate --to advanced --apply (or init --mode advanced)', { class: 'recoverable', suggest: ['Lite: record the task under "Current task" / "Next action" in PROGRESS.md instead', 'only if the user wants layered memory: init --mode advanced (new project) or migrate --to advanced --apply'] });
  const all = [...tasksIn(ctx.root), ...tasksIn(ctx.root, 'archive/tasks')];
  if (op === 'list') return emit(flags, all.map((t) => ({ id: t.id, status: t.f.status, owner: t.f.owner || null, title: t.title })), all.map((t) => `${t.id} [${t.f.status}] ${t.f.owner ? '@' + t.f.owner + ' ' : ''}${t.title}`).join('\n') || 'no tasks');
  if (op === 'new') {
    if (!a) throw new Fail(EXIT.USAGE, 'usage: task new "title"');
    const n = all.reduce((m, t) => Math.max(m, +t.id.slice(5)), 0) + 1, id = `TASK-${String(n).padStart(3, '0')}`;
    const tpl = readText(path.join(TPL_DIR, 'TASK.md'));
    writeAtomic(ctx, `${MEM}/tasks/${id}.md`, tpl.replace('{{ID}}', () => id).replace('{{TITLE}}', () => oneLine(a, 200)), { expectHash: 'none' });
    return emit(flags, { id }, `created ${id}`);
  }
  const t = tasksIn(ctx.root).find((x) => x.id === a);
  if (!t) throw new Fail(EXIT.NO_EVIDENCE, `${a || '(no id)'} not found in active tasks`, { class: 'recoverable', valid: tasksIn(ctx.root).map((x) => x.id), suggest: ['run: task list', 'pass one of the listed TASK-n ids'] });
  if (op === 'claim') {
    const me = currentSessionId(flags);
    if (!me) throw new Fail(EXIT.USAGE, 'claim needs a session: `session start --agent NAME`, then pass --session ID (or set AI_SWITCH_SESSION)');
    const sessions = readSessions(ctx);
    if (!sessions.some((s) => s.id === me)) throw new Fail(EXIT.NO_EVIDENCE, `unknown session ${me} on this worktree`, { class: 'recoverable', valid: sessions.map((x) => x.id), suggest: ['run: session list', 'or session start --agent NAME for a new id'] });
    const owner = t.f.owner;
    if (owner && owner !== me) {
      const os = sessions.find((s) => s.id === owner);
      const live = os ? os.active : Date.now() - Date.parse(t.f.claimed_at || 0) < staleMs(ctx); // other worktree/machine: judge by claim age only
      if (live || !flags.takeover) throw new Fail(EXIT.CONFLICT, `${t.id} is owned by ${owner}${live ? ' (active)' : ' (looks stale or released; add --takeover to claim it explicitly)'}. Pick another task or use a separate worktree.`, { class: live ? 'critical' : 'recoverable', suggest: live ? [`STOP: ${t.id} is actively owned; pick another task or ask the user`] : [`the claim looks stale: retry with --takeover`], owner, live });
    }
    setTaskFields(ctx, t, { owner: me, claimed_at: nowIso(), branch: st.branch || '', worktree: st.worktree.id || '', ...(owner && owner !== me ? { previous_owner: owner } : {}) });
    const s = sessions.find((x) => x.id === me); if (s) { s.taskId = t.id; s.lastActivity = nowIso(); saveSession(ctx, s); }
    return emit(flags, { id: t.id, owner: me }, `${t.id} claimed by ${me}. (Local/advisory: does not coordinate across machines.)`);
  }
  if (op === 'set') {
    if (!STATUSES.includes(b)) throw new Fail(EXIT.USAGE, `status must be one of ${STATUSES.join('|')}`);
    if (b === 'verified') { const problems = taskEvidence(ctx, t, (flags.verify || '').split(',').filter(Boolean)); if (problems.length) throw new Fail(EXIT.NO_EVIDENCE, `cannot mark ${t.id} verified:\n  ` + problems.join('\n  '), { class: 'recoverable', suggest: ['run the missing verification: verify run --kind test --task ' + t.id + ' --criteria AC-n -- <cmd>', 'then: task set ' + t.id + ' verified --verify V-n', 'or leave the task as implemented / not-tested (never claim verified without evidence)'], problems }); }
    setTaskFields(ctx, t, { status: b });
    return emit(flags, { id: t.id, status: b }, `${t.id} -> ${b}`);
  }
  throw new Fail(EXIT.USAGE, 'usage: task list | new "title" | claim ID | set ID STATUS [--verify V-n,V-m]');
}
