// Project-type detection and (never executed) verification suggestions.
import fs from 'node:fs';
import path from 'node:path';
import { MEM, emit, exists, readText } from './util.mjs';

const SKIP_DIRS = new Set(['node_modules', '.git', 'Library', 'Temp', 'Logs', 'obj', 'bin', 'build', 'dist', 'Pods', '.gradle', '.venv', 'venv', 'target', 'DerivedData', '.next', MEM]);
const PRESERVE = { ios: 'Xcode project/workspace, scheme, target, deployment target, build config, SPM deps, simulator/device status', macos: 'Xcode project, scheme, deployment target, signing/notarization status', android: 'Gradle modules, build variants, SDK levels, Kotlin/Java config, build+test results', gradle: 'Gradle modules, JDK, build+test results', unity: 'editor version, build target, active scenes, prefabs, asset GUIDs/.meta integrity, EditMode/PlayMode results; never commit Library/Temp/Logs', unreal: 'engine version, target platforms, modules; never commit Binaries/Intermediate/Saved/DerivedDataCache', godot: 'engine version, main scene, export presets', dotnet: 'SDK/TFM, solution layout, test results', python: 'interpreter version, env tool, test results', node: 'Node version, package manager, scripts', firebase: 'rules, functions, emulator/deploy state; NEVER deploy from a checkpoint', supabase: 'schema, migrations, RLS policies, functions, deploy state; NEVER migrate/deploy production from a checkpoint' };
const FIXED = { python: ['test', 'pytest'], rust: ['test', 'cargo test'], go: ['test', 'go test ./...'], dotnet: ['test', 'dotnet test'], android: ['test', './gradlew test'], gradle: ['test', './gradlew test'], swift: ['test', 'swift test'], ios: ['test', 'xcodebuild test -scheme <SCHEME> -destination <DEST>  (read scheme/destination from the project; do not guess)'], macos: ['test', 'xcodebuild test -scheme <SCHEME>'], unity: ['test', 'Unity EditMode/PlayMode tests (editor or -runTests); record unavailable if no editor'] };

export function detectData(ctx) {
  const found = new Map();
  const add = (t, d) => { if (!found.has(t)) found.set(t, new Set()); found.get(t).add(d || '.'); };
  const walk = (dir, depth) => {
    let ents; try { ents = fs.readdirSync(path.join(ctx.root, dir), { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const rel = dir ? `${dir}/${e.name}` : e.name, n = e.name;
      if (e.isDirectory()) {
        if (/\.(xcodeproj|xcworkspace)$/.test(n)) {
          let t = 'ios';
          try { const pb = readText(path.join(ctx.root, rel, 'project.pbxproj')); if (/SDKROOT = macosx/.test(pb) && !/SDKROOT = iphoneos/.test(pb)) t = 'macos'; } catch { /* workspace */ }
          add(t, dir);
        }
        if (n === 'ProjectSettings' && exists(path.join(ctx.root, rel, 'ProjectVersion.txt'))) add('unity', dir);
        if (n === 'supabase' && exists(path.join(ctx.root, rel, 'config.toml'))) add('supabase', dir);
        if (depth < 2 && !SKIP_DIRS.has(n) && !n.startsWith('.')) walk(rel, depth + 1);
        continue;
      }
      if (n === 'Package.swift') add('swift', dir);
      else if (n === 'AndroidManifest.xml') add('android', dir);
      else if (/^build\.gradle(\.kts)?$/.test(n)) add('gradle', dir);
      else if (/\.uproject$/.test(n)) add('unreal', dir);
      else if (n === 'project.godot') add('godot', dir);
      else if (/\.(csproj|fsproj|sln)$/.test(n)) add('dotnet', dir);
      else if (['pyproject.toml', 'requirements.txt', 'setup.py', 'Pipfile'].includes(n)) add('python', dir);
      else if (n === 'Cargo.toml') add('rust', dir);
      else if (n === 'go.mod') add('go', dir);
      else if (n === 'firebase.json') add('firebase', dir);
      else if (n === 'tsconfig.json') add('typescript', dir);
      else if (n === 'package.json') {
        add('node', dir);
        try { const pj = JSON.parse(readText(path.join(ctx.root, rel))); const deps = { ...pj.dependencies, ...pj.devDependencies }; for (const k of ['react', 'next', 'vue', 'typescript']) if (deps[k]) add(k, dir); } catch { /* malformed package.json */ }
      }
    }
  };
  walk('', 0);
  const types = [...found.keys()].sort();
  const dirs = new Set([...found.values()].flatMap((s) => [...s]));
  const monorepo = ['pnpm-workspace.yaml', 'turbo.json', 'nx.json', 'lerna.json'].some((f) => exists(path.join(ctx.root, f))) || dirs.size > 1;
  const suggest = [];
  const scripts = (d) => { try { return Object.keys(JSON.parse(readText(path.join(ctx.root, d, 'package.json'))).scripts || {}); } catch { return []; } };
  for (const d of found.get('node') || []) for (const s of scripts(d).filter((s) => /^(test|lint|build|typecheck|check)$/.test(s))) suggest.push({ type: 'node', dir: d, kind: ['build', 'lint', 'typecheck'].includes(s) ? s : 'test', command: `npm run ${s}` });
  for (const [t, [kind, command]] of Object.entries(FIXED)) for (const d of found.get(t) || []) suggest.push({ type: t, dir: d, kind, command });
  return { types, projects: Object.fromEntries([...found].map(([k, v]) => [k, [...v]])), monorepo, verificationSuggestions: suggest, preserve: Object.fromEntries(types.filter((t) => PRESERVE[t]).map((t) => [t, PRESERVE[t]])), note: 'Suggestions are NOT executed. Run only what is appropriate and authorized; otherwise record "unavailable"/"not-tested".' };
}

export function cmdDetect(ctx, flags) {
  const d = detectData(ctx);
  emit(flags, d, [`types: ${d.types.join(', ') || '(generic repository)'}${d.monorepo ? ' | monorepo/multi-project' : ''}`, ...d.verificationSuggestions.map((s) => `  [${s.type}${s.dir !== '.' ? ' ' + s.dir : ''}] ${s.kind}: ${s.command}`), d.note].join('\n'));
}
