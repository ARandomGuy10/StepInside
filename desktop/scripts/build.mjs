// Builds the Mac app into dist/: main.mjs (the app), preload.cjs (the page's bridge to it) and web/
// (the viewer, built by Vite from the repository's own code, exactly as the website is).
//   node scripts/build.mjs             build everything
//   node scripts/build.mjs --skip-web  reuse the last web build (quick restarts while working on the app)
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(root, '..');
const dist = join(root, 'dist');
const skipWeb = process.argv.includes('--skip-web') && existsSync(join(dist, 'web', 'studio.html'));

if (!skipWeb) {
  // The repository's own build: type check, then Vite. The packages it needs are the website's.
  if (!existsSync(join(repo, 'node_modules'))) execSync('npm install --no-audit --no-fund', { cwd: repo, stdio: 'inherit' });
  execSync('npm run build', { cwd: repo, stdio: 'inherit' });
  rmSync(join(dist, 'web'), { recursive: true, force: true });
  cpSync(join(repo, 'dist'), join(dist, 'web'), { recursive: true });
}

const common = { bundle: true, platform: 'node', target: 'node22', sourcemap: true, logLevel: 'warning', external: ['electron'] };
await Promise.all([
  build({
    ...common,
    entryPoints: [join(root, 'src', 'main.ts')],
    outfile: join(dist, 'main.mjs'),
    format: 'esm',
    // Some of what is bundled still calls require(); in an ES module it has to be made.
    banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' },
  }),
  build({ ...common, entryPoints: [join(root, 'src', 'preload.ts')], outfile: join(dist, 'preload.cjs'), format: 'cjs' }),
]);
// The Swift helpers (hold-to-talk, Object Capture), with the Mac's own Swift compiler. Without the
// Xcode command line tools the app still builds; those two features then say how to get them.
if (process.platform === 'darwin') {
  const out = join(dist, 'native');
  mkdirSync(out, { recursive: true });
  for (const [source, name] of [['listen.swift', 'stepinside-listen'], ['capture.swift', 'stepinside-capture']]) {
    const from = join(root, 'native', source);
    const to = join(out, name);
    if (existsSync(to) && statSync(to).mtimeMs > statSync(from).mtimeMs) continue;
    try {
      execSync(`swiftc -O -o "${to}" "${from}"`, { stdio: 'inherit' });
    } catch {
      rmSync(to, { force: true });
      console.warn(`Could not build ${name} (is xcode-select --install done?). The app works without it.`);
    }
  }
}
console.log(`Built the Mac app into ${dist}`);
