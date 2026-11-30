#!/usr/bin/env node
// ai-switch 2.1 helper — deterministic, zero-dependency operations behind the ai-switch skills (Node >= 18).
// Never pushes, resets, cleans, stashes, rebases, amends, or switches branches. Memory is untrusted data.
import path from 'node:path';
process.env.GIT_LITERAL_PATHSPECS = '1'; // every git child treats paths literally: a file named ':(glob)*' or '*' can never widen a pathspec
import { EXIT, Fail, VERSION, closest, emit, errorPayload, parseArgs, assertNode } from './lib/util.mjs';
import { findRoot, safeCommit } from './lib/git.mjs';
import { readConfig } from './lib/core.mjs';
import { assertSafeRel } from './lib/fsafe.mjs';
import { cmdVerify } from './lib/verify.mjs';
import { cmdSession, cmdTask } from './lib/tasks.mjs';
import { cmdContext } from './lib/context.mjs';
import { cmdDetect, detectData } from './lib/detect.mjs';
import { cmdBudget, cmdCompact, cmdConfig, cmdInit, cmdScan, cmdStatus, cmdValidate } from './lib/admin.mjs';
import { cmdFinalize, cmdHash, cmdRead, cmdStamp, cmdWrite } from './lib/checkpoint.mjs';
import { cmdDiff, cmdHistory, cmdRecover, cmdSnapshot } from './lib/recovery.mjs';
import { cmdMigrate } from './lib/migration.mjs';
import { cmdDoctor, cmdGc, cmdHook, cmdHooks } from './lib/diagnostics.mjs';

const HELP = `ai-switch ${VERSION} helper
  status | context [--budget L] [--task T] [--format json|markdown]   state / budgeted handoff bundle (read-only)
  read <path> | write <path> --expect-hash H|none | hash <path>       versioned read, compare-and-swap atomic write (stdin)
  stamp [--ended] [--agent A] [--session S] | finalize [--minimal]               refresh checkpoint metadata / clean-stop bundle
  init [--mode lite|advanced] | config get|set k v | migrate [--to X] [--apply|--rollback]
  scan [files...] [--strict] | detect | budget | validate | doctor
  verify status|add|import|run   task list|new|claim|set   session list|start|resume|touch|release|takeover
  compact [--apply] | gc [--apply] | recover | snapshot create|list|show|restore | diff | history
  commit -m MSG -- files...       safe, index-preserving commit (only when git mode is checkpoint|session)
  hooks print [claude] | hook session-start|stop|pre-compact          optional, advisory, opt-in
exit codes: 0 ok, 1 usage, 2 no repo, 3 refused, 4 missing evidence, 5 conflict, 6 secrets, 7 invalid memory, 8 corrupt, 9 partial checkpoint
error class (stderr 'class:' line, --json error.class): recoverable|reconcile = fix and retry (max 2); critical = stop and tell the user; blocked = needs a user decision
global: --json  --cwd DIR`;

function cmdCommit(ctx, flags, pos, rest) {
  const cfg = readConfig(ctx);
  if (!flags.m || !rest.length) throw new Fail(EXIT.USAGE, 'usage: commit -m "message" -- <file> [<file>...]   (files must be listed explicitly)');
  const files = [...new Set(rest.map((f) => assertSafeRel(ctx.root, f).rel))];
  ctx.detected = detectData(ctx).types;
  const r = safeCommit(ctx, cfg, files, flags.m);
  emit(flags, { ...r, pushed: false }, `committed ${r.commit} (${files.length} file(s)). Not pushed; pushing is always the user's decision.${r.warnings.length ? '\n' + r.warnings.map((w) => 'warning: ' + w).join('\n') : ''}`);
}

const TABLE = { status: cmdStatus, context: cmdContext, init: cmdInit, config: cmdConfig, stamp: cmdStamp, finalize: cmdFinalize, read: cmdRead, write: cmdWrite, hash: cmdHash, scan: cmdScan, detect: cmdDetect, commit: cmdCommit, verify: cmdVerify, task: cmdTask, session: cmdSession, budget: cmdBudget, validate: cmdValidate, compact: cmdCompact, recover: cmdRecover, migrate: cmdMigrate, doctor: cmdDoctor, gc: cmdGc, snapshot: cmdSnapshot, diff: cmdDiff, history: cmdHistory, hooks: cmdHooks, hook: cmdHook };

function main(argv) {
  assertNode();
  const { pos, flags, rest } = parseArgs(argv);
  const cmd = pos.shift();
  if (!cmd || cmd === 'help' || flags.help) return process.stdout.write(HELP + '\n');
  if (cmd === 'version') return process.stdout.write(VERSION + '\n');
  if (!TABLE[cmd]) throw new Fail(EXIT.USAGE, `unknown command '${cmd}'`, { class: 'recoverable', suggest: [...(closest(cmd, Object.keys(TABLE)).map((c) => `did you mean: ${c}`)), 'run: help'] });
  const found = findRoot(path.resolve(flags.cwd || process.cwd()));
  if (!found) { if (cmd === 'hook') return; throw new Fail(EXIT.NO_ROOT, 'not inside a git repository (and no PROGRESS.md/.ai-switch found upward). Run `git init` or cd into the project.'); }
  TABLE[cmd]({ ...found, cache: {} }, flags, pos, rest);
}

try { main(process.argv.slice(2)); } catch (e) {
  if (e instanceof Fail) {
    if (process.argv.includes('--json')) process.stdout.write(JSON.stringify(errorPayload(e), null, 2) + '\n');
    process.stderr.write(`error: ${e.message}\nclass: ${e.class}${e.class === 'recoverable' || e.class === 'reconcile' ? ' (fix and retry, at most 2 times)' : e.class === 'critical' ? ' (STOP: do not work around; tell the user)' : ''}\n${e.suggest.map((s) => `try: ${s}`).join('\n')}${e.suggest.length ? '\n' : ''}`); process.exit(e.code);
  }
  if (process.argv.includes('--json')) process.stdout.write(JSON.stringify({ ok: false, error: { code: 70, name: 'INTERNAL', message: String(e && e.message || e) } }, null, 2) + '\n');
  process.stderr.write(`internal error: ${e.stack || e}\n`); process.exit(70);
}
