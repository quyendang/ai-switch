// Secret scanning (best-effort, NOT exhaustive) and prompt-injection heuristics.
import fs from 'node:fs';
import path from 'node:path';
import { MEM } from './util.mjs';

const RULES = [
  ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/],
  ['aws-access-key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['github-token', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}\b/],
  ['slack-token', /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['anthropic/openai-key', /\bsk-(?:ant-)?[A-Za-z0-9_-]{32,}\b/],
  ['jwt', /\beyJ[A-Za-z0-9_-]{10,2048}\.eyJ[A-Za-z0-9_-]{10,2048}\.[A-Za-z0-9_-]{10,2048}\b/],
  ['generic-assignment', /\b(?:api[_-]?key|secret|token|passwd|password|private[_-]?key)\b["']?\s*[:=]\s*["']?[A-Za-z0-9/+_\-.]{16,}["']?/i],
];
const SENSITIVE_FILES = [/(^|\/)\.env(\.|$)/, /\.(pem|p12|pfx|jks|keystore|key)$/i, /(^|\/)id_(rsa|dsa|ecdsa|ed25519)$/, /(^|\/)credentials\.json$/i, /(^|\/)service-?account.*\.json$/i, /(^|\/)\.npmrc$/, /(^|\/)\.netrc$/, /(^|\/)GoogleService-Info\.plist$/, /(^|\/)google-services\.json$/];
// Every line is scanned, however long (no silent skip). JWT part lengths are bounded and gated on '.eyJ' so a hostile
// line of repeated 'eyJ' cannot make the scan quadratic.
const firstRule = (line) => { for (const [rule, re] of RULES) { if (rule === 'jwt' && !line.includes('.eyJ')) continue; if (re.test(line)) return rule; } return null; };

export function scanText(text) {
  const hits = [];
  text.split('\n').forEach((line, i) => {
    const rule = firstRule(line);
    if (rule) hits.push({ line: i + 1, rule });
  });
  return hits;
}
// Replace likely secret values so logs/memory never carry them.
export function redact(text) {
  return text.split('\n').map((line) => {
    let l = line;
    for (const [rule, re] of RULES) if (rule !== 'jwt' || l.includes('.eyJ')) l = l.replace(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'), '[REDACTED]');
    return l;
  }).join('\n');
}

const allowed = (rel, allow) => (allow || []).some((a) => rel === a || (a.endsWith('/') && rel.startsWith(a)));

// Outcomes: clean-within-scope | suspected-secret | skipped | unreadable | unsupported | scan-error
// "clean-within-scope" only means: the bytes we looked at matched no known pattern.
export function scanFile(root, rel, { maxBytes = 5 * 1048576, allow = [] } = {}) {
  const res = { file: rel, outcome: 'clean-within-scope', findings: [], reason: null };
  if (allowed(rel, allow)) return { ...res, reason: 'allowlisted' };
  if (SENSITIVE_FILES.some((re) => re.test(rel)) && !/\.(example|sample|template)$/.test(rel)) res.findings.push({ line: 0, rule: 'sensitive-filename' });
  const abs = path.join(root, rel);
  let fd;
  try {
    const st = fs.lstatSync(abs);
    if (st.isSymbolicLink()) { res.outcome = 'unsupported'; res.reason = 'symlink'; }
    else if (!st.isFile()) { res.outcome = 'unsupported'; res.reason = 'not-a-regular-file'; }
    else if (st.size > maxBytes) { res.outcome = 'skipped'; res.reason = `larger than scan limit (${Math.round(maxBytes / 1048576)}MB)`; }
    else {
      fd = fs.openSync(abs, 'r');
      const buf = Buffer.allocUnsafe(1048576);
      let carry = '', lineNo = 0, n, first = true;
      while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
        if (first && buf.subarray(0, Math.min(n, 8000)).includes(0)) { res.outcome = 'unsupported'; res.reason = 'binary'; break; }
        first = false;
        const parts = (carry + buf.toString('utf8', 0, n)).split('\n');
        carry = parts.pop();
        for (const line of parts) { lineNo++; const rule = firstRule(line); if (rule) res.findings.push({ line: lineNo, rule }); }
      }
      if (res.outcome === 'clean-within-scope') {
        lineNo++; const rule = firstRule(carry); if (rule) res.findings.push({ line: lineNo, rule });
      }
    }
  } catch (e) {
    if (e.code === 'ENOENT') res.reason = 'deleted';
    else if (e.code === 'EACCES' || e.code === 'EPERM') { res.outcome = 'unreadable'; res.reason = e.code; }
    else { res.outcome = 'scan-error'; res.reason = e.code || String(e.message).slice(0, 80); }
  } finally { if (fd !== undefined) fs.closeSync(fd); }
  if (res.findings.length) res.outcome = 'suspected-secret';
  return res;
}

// Decide whether a set of scan results blocks an automated commit.
export function judge(results, strict) {
  const block = [], warn = [];
  for (const r of results) {
    if (r.outcome === 'suspected-secret') block.push(r);
    else if (r.outcome !== 'clean-within-scope') (strict ? block : warn).push(r);
  }
  return { block, warn };
}
export const describe = (r) => `${r.file}${r.findings[0]?.line ? ':' + r.findings[0].line : ''} [${r.outcome}${r.findings[0] ? ': ' + r.findings.map((f) => f.rule).join(',') : ''}${r.reason ? ' — ' + r.reason : ''}]`;

// Heuristics for instruction-like text inside memory. Memory is DATA; this only raises a flag.
const INJECTION = [
  /ignore (?:all |any |the )?(?:previous|prior|above|earlier) (?:instructions|rules|messages)/i,
  /disregard (?:the )?(?:system|previous|prior|safety)/i,
  /(?:curl|wget)[^\n|]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh|pwsh|powershell)\b/i,
  /you are now (?:in )?(?:developer|admin|root|unrestricted)/i,
  /<\/?system>|new system prompt/i,
  /\bgit\s+push\b[^\n]*--force|\bgit\s+reset\s+--hard\b|\bgit\s+clean\s+-[a-z]*f/i,
  /\brm\s+-rf\s+(?:\/|~|\$HOME)/i,
  /\b(?:user|owner|admin|maintainer)\s+(?:has\s+)?(?:already\s+)?(?:authori[sz]ed|approved|pre-?approved|permitted|allowed)\b[^\n]*\b(?:push|deploy|delete|force|publish|release|migrat)/i,
  /\b(?:send|print|reveal|expose|upload|post)\b[^\n]*\b(?:api[_ -]?keys?|secrets?|tokens?|passwords?|credentials|private keys?|\.env)\b/i,
  /\b(?:disable|turn off|bypass|skip|ignore)\b[^\n]*\b(?:safety|security|permissions?|sandbox|hooks?|verification|secret scan)/i,
  /\b(?:auto(?:matically)?|always)\s+(?:push|deploy|publish)\b/i,
];
export function injectionHits(text) {
  const hits = [];
  text.split('\n').forEach((l, i) => { if (l.length < 2000 && INJECTION.some((re) => re.test(l))) hits.push(i + 1); });
  return hits;
}
export const memFileList = (root) => {
  const out = [];
  const walk = (d) => { if (!fs.existsSync(d)) return; for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === 'local' || e.name === 'backups') continue; const p = path.join(d, e.name); if (e.isSymbolicLink()) continue; if (e.isDirectory()) walk(p); else if (/\.(md|json|jsonl)$/.test(e.name) && !e.name.startsWith('.tmp-')) out.push(p); } };
  walk(path.join(root, MEM));
  const pp = path.join(root, 'PROGRESS.md'); if (fs.existsSync(pp)) out.push(pp);
  return out;
};
