// Shared test helpers. Every destructive scenario runs in a temp repo, never in this repository.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const S = path.join(ROOT, 'skills', 'ai-switch', 'scripts', 'ai-switch.mjs');
export const INSTALL = path.join(ROOT, 'install.mjs');
const sh = (cwd, cmd, args, input, env) => spawnSync(cmd, args, { cwd, encoding: 'utf8', input, env: env ? { ...process.env, ...env } : process.env });
export const ais = (cwd, ...args) => {
  const i = args.indexOf('<<'); const input = i >= 0 ? args.splice(i)[1] : undefined;
  const r = sh(cwd, process.execPath, [S, ...args], input);
  return { code: r.status, out: r.stdout, err: r.stderr, json: () => JSON.parse(r.stdout) };
};
// async variant for real parallel processes
export const aisAsync = (cwd, args, input) => new Promise((resolve) => {
  const p = spawn(process.execPath, [S, ...args], { cwd });
  let out = '', err = ''; p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d));
  p.on('close', (code) => resolve({ code, out, err }));
  if (input !== undefined) p.stdin.end(input); else p.stdin.end();
});
export const git = (cwd, ...a) => sh(cwd, 'git', a).stdout.trim();
export const gitr = (cwd, ...a) => sh(cwd, 'git', a);
export function repo({ commit = true, name = 'proj' } = {}) {
  const d = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aisw-'))), name);
  fs.mkdirSync(d, { recursive: true });
  git(d, 'init', '-q'); git(d, 'config', 'user.email', 't@t.t'); git(d, 'config', 'user.name', 't'); git(d, 'config', 'commit.gpgsign', 'false');
  if (commit) { fs.writeFileSync(path.join(d, 'a.txt'), 'a\n'); git(d, 'add', '.'); git(d, 'commit', '-qm', 'init'); }
  return d;
}
export const W = (d, f, c) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); };
export const R = (d, f) => fs.readFileSync(path.join(d, f), 'utf8');
export const status = (d) => ais(d, 'status', '--json').json();
export const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aisw-t-')));
export const installer = (cwd, args, env) => { const r = sh(cwd, process.execPath, [INSTALL, ...args], undefined, env); return { code: r.status, out: r.stdout, err: r.stderr }; };
export const index = (d) => git(d, 'ls-files', '-s');
