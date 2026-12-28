// Builds the Mac installer: release/Step-Inside-mac-<arch>.dmg (`npm run package:mac`). Run it on a Mac.
//
// The app is ad-hoc signed, not signed with an Apple Developer ID, so a copy downloaded from the web is
// stopped by macOS the first time (System Settings › Privacy & Security › Open Anyway). One you built
// yourself is not marked as downloaded, so it just opens.
//
// electron-builder packs a small app folder (build/app) holding only dist/: everything the app needs is
// bundled into dist/main.mjs, so it ships no node_modules and nothing is compiled.
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin') {
  console.error('Build the .dmg on a Mac: macOS tools (hdiutil, codesign) make it. To try the app here, run npm start.');
  process.exit(1);
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd) => execSync(cmd, { cwd: root, stdio: 'inherit' });

rmSync(join(root, 'dist'), { recursive: true, force: true });
run('node scripts/build.mjs');
rmSync(join(root, 'release'), { recursive: true, force: true });

const own = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const app = join(root, 'build', 'app');
rmSync(app, { recursive: true, force: true });
mkdirSync(app, { recursive: true });
cpSync(join(root, 'dist'), join(app, 'dist'), { recursive: true, filter: (f) => !f.endsWith('.map') });
writeFileSync(
  join(app, 'package.json'),
  JSON.stringify({ name: 'step-inside', productName: own.productName, version: own.version, description: 'Step Inside for Mac', type: 'module', main: 'dist/main.mjs' }, null, 2),
);

// electron-builder needs the exact Electron version; package.json may only have a range.
const electronVersion = createRequire(join(root, 'package.json'))('electron/package.json').version;
const extra = process.argv.slice(2).join(' ');
run(`npx electron-builder --mac dmg --config electron-builder.json -c.electronVersion=${electronVersion} -c.dmg.artifactName='Step-Inside-mac-\${arch}.\${ext}' ${extra}`);

const out = join(root, 'release');
console.log(`\nDone: ${readdirSync(out).filter((f) => f.endsWith('.dmg')).map((f) => join(out, f)).join(', ')}`);
