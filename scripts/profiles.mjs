// Starts the built server (dist/index.js) with several settings profiles and
// asks each for tools/list over MCP stdio. Uses a fake account: listing tools
// never connects to iCloud.

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const ACCOUNT = { ICLOUD_APPLE_ID: 'test@example.com', ICLOUD_APP_PASSWORD: 'nep-wachtwoord-123' };

export const PROFILES = {
  'A. Standaard (alleen Agenda lezen)': {},
  'B. Alles lezen': { ICLOUD_ENABLE_CONTACTS: 'true', ICLOUD_ENABLE_MAIL: 'true' },
  'C. Lezen + schrijven, geen verwijderen': { ICLOUD_ENABLE_CONTACTS: 'true', ICLOUD_ENABLE_MAIL: 'true', ICLOUD_ALLOW_WRITE: 'true' },
  'D. Mail lezen + verzenden (zonder ontvangers)': { ICLOUD_ENABLE_CALENDAR: 'false', ICLOUD_ENABLE_MAIL: 'true', ICLOUD_ALLOW_MAIL_SEND: 'true' },
  'E. Alles aan': {
    ICLOUD_ENABLE_CONTACTS: 'true', ICLOUD_ENABLE_MAIL: 'true', ICLOUD_ALLOW_WRITE: 'true',
    ICLOUD_ALLOW_DESTRUCTIVE: 'true', ICLOUD_ALLOW_MAIL_SEND: 'true', ICLOUD_MAIL_ALLOWED_RECIPIENTS: 'jan@voorbeeld.nl',
  },
};

export async function listTools(extra) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['dist/index.js'],
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...ACCOUNT, ...extra },
    stderr: 'pipe',
  });
  let stderr = '';
  transport.stderr?.on('data', (chunk) => (stderr += chunk));
  const client = new Client({ name: 'profielen', version: '1.0.0' });
  await client.connect(transport);
  const { tools } = await client.listTools();
  await client.close();
  return { tools: tools.map((t) => t.name), stderr };
}

const results = {};
for (const [name, env] of Object.entries(PROFILES)) results[name] = await listTools(env);

const all = [...new Set(Object.values(results).flatMap((r) => r.tools))];
const columns = Object.keys(results).map((n) => n.slice(0, 2).trim().replace('.', ''));
console.log(`| Tool | ${columns.join(' | ')} |`);
console.log(`|---|${columns.map(() => ':-:').join('|')}|`);
for (const tool of all) {
  console.log(`| \`${tool}\` | ${Object.values(results).map((r) => (r.tools.includes(tool) ? '✓' : '·')).join(' | ')} |`);
}
console.log(`| **Aantal** | ${Object.values(results).map((r) => `**${r.tools.length}**`).join(' | ')} |`);
console.log();
for (const [name, r] of Object.entries(results)) {
  console.log(`${name}:`);
  console.log(r.stderr.trim().split('\n').map((l) => `  ${l}`).join('\n'));
  if (r.stderr.includes(ACCOUNT.ICLOUD_APP_PASSWORD)) throw new Error('WACHTWOORD IN LOG!');
}
