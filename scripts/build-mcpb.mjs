// Packs the bundled server plus the manifest into dist/icloud-mcp-<version>.mcpb,
// which installs in Claude Desktop with a double click.

import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const BUILD_DIR = 'build';
const manifest = JSON.parse(await readFile('manifest.json', 'utf8'));
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const OUTPUT = `dist/icloud-mcp-${pkg.version}.mcpb`;

if (manifest.version !== pkg.version) {
  throw new Error(`Version in manifest.json (${manifest.version}) differs from package.json (${pkg.version}).`);
}
if (!existsSync('dist/index.js')) {
  throw new Error('dist/index.js is missing. Run "npm run build" first.');
}

await rm(BUILD_DIR, { recursive: true, force: true });
await mkdir(`${BUILD_DIR}/server`, { recursive: true });
await cp('manifest.json', `${BUILD_DIR}/manifest.json`);
await cp('dist/index.js', `${BUILD_DIR}/server/index.js`);
await cp('README.md', `${BUILD_DIR}/README.md`);
await cp('LICENSE', `${BUILD_DIR}/LICENSE`);
await cp('dist/THIRD_PARTY_NOTICES.md', `${BUILD_DIR}/THIRD_PARTY_NOTICES.md`);
await cp('assets/icon.png', `${BUILD_DIR}/icon.png`);

execFileSync('npx', ['--no-install', 'mcpb', 'validate', `${BUILD_DIR}/manifest.json`], { stdio: 'inherit' });
await rm(OUTPUT, { force: true });
execFileSync('npx', ['--no-install', 'mcpb', 'pack', BUILD_DIR, OUTPUT], { stdio: 'inherit' });

const { size } = await stat(OUTPUT);
console.log(`\n${OUTPUT}: ${(size / 1024).toFixed(0)} kB`);
