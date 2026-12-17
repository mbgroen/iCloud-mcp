/**
 * Entry point: starts the MCP server on stdio.
 *
 * Nothing may be written to stdout except MCP protocol messages, so all
 * diagnostics go to stderr, and every line passes the redactor.
 */

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ConfigError, describeRights, loadConfig } from './config.js';
import { keychainPassword } from './keychain.js';
import { redactorFor } from './redact.js';
import { createServer, SERVER_NAME, SERVER_VERSION, toolsFor } from './server.js';

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig(process.env, keychainPassword);
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`[${SERVER_NAME}] Configuration error: ${error.message}`);
      process.exit(1);
    }
    throw error;
  }
  const redactor = redactorFor(config.appleId, config.mailAddress, config.password);
  const log = (message: string) => console.error(redactor.redact(`[${SERVER_NAME}] ${message}`));

  for (const warning of config.warnings) log(`Warning: ${warning}`);
  const server = createServer(config);
  log(`v${SERVER_VERSION} started. ${describeRights(config)}. ${toolsFor(config).length} tools available.`);

  process.on('uncaughtException', (error) => log(`Unexpected error: ${error.message}`));
  process.on('unhandledRejection', (reason) => log(`Unexpected error: ${reason instanceof Error ? reason.message : String(reason)}`));

  await server.connect(new StdioServerTransport());
}

main().catch((error: unknown) => {
  console.error(`[${SERVER_NAME}] Fatal error: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
