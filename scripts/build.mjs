// Bundles the server into a single self-contained JavaScript file.
// A single file keeps the .mcpb small and means the extension has no
// node_modules to install or audit on the user's machine.

import { build } from 'esbuild';
import { chmod, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const banner = `#!/usr/bin/env node
// icloud-mcp - gegenereerd bestand, bewerk src/ en draai 'npm run build'.
import { createRequire as __createRequire } from 'node:module';
import { fileURLToPath as __fileURLToPath } from 'node:url';
import { dirname as __dirnameOf } from 'node:path';
const require = __createRequire(import.meta.url);
const __filename = __fileURLToPath(import.meta.url);
const __dirname = __dirnameOf(__filename);
`;

await mkdir('dist', { recursive: true });

const result = await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  banner: { js: banner },
  minify: false,
  sourcemap: false,
  logLevel: 'info',
  metafile: true,
});

await chmod('dist/index.js', 0o755);

const bytes = Object.values(result.metafile.outputs)[0]?.bytes ?? 0;
console.log(`dist/index.js: ${(bytes / 1024).toFixed(0)} kB`);

// Licence notices of every bundled package, shipped next to the server.
const packages = new Set();
for (const input of Object.keys(result.metafile.inputs)) {
  const match = /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(input);
  if (match) packages.add(match[1]);
}
const sections = [];
for (const name of [...packages].sort()) {
  const dir = join('node_modules', name);
  const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
  const licenceFile = (await readdir(dir)).find((f) => /^(licen[cs]e|copying)(\.|$)/i.test(f));
  const text = licenceFile ? (await readFile(join(dir, licenceFile), 'utf8')).trim() : `License: ${pkg.license ?? 'unknown'}`;
  sections.push(`## ${name} ${pkg.version} (${pkg.license ?? 'unknown'})\n\n\`\`\`text\n${text}\n\`\`\``);
}
await writeFile(
  'dist/THIRD_PARTY_NOTICES.md',
  `# Licenties van gebundelde software\n\nDe server in deze extensie bevat de volgende pakketten.\n\n${sections.join('\n\n')}\n`,
);
console.log(`dist/THIRD_PARTY_NOTICES.md: ${packages.size} pakketten`);
