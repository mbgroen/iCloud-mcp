/**
 * Optional password lookup in the macOS Keychain.
 *
 * Claude Desktop stores the app-specific password itself (a sensitive
 * setting). Claude Code has no secret store for MCP servers, so there the
 * password can live in the Keychain instead of in a config file:
 *
 *   security add-generic-password -s icloud-mcp -a <apple-id> -w
 */

import { execFileSync } from 'node:child_process';

export const KEYCHAIN_SERVICE = 'icloud-mcp';

export function keychainPassword(appleId: string): string | undefined {
  if (process.platform !== 'darwin' || !appleId) return undefined;
  try {
    const output = execFileSync(
      '/usr/bin/security',
      ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', appleId, '-w'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 },
    );
    const password = output.replace(/\r?\n$/, '');
    return password || undefined;
  } catch {
    return undefined;
  }
}
