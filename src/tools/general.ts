/**
 * General tools, available whatever is switched on.
 */

import { z } from 'zod';
import { defineTool } from './types.js';
import { ACCESS_LEVEL_LABELS, SERVICES, SERVICE_LABELS } from '../config.js';
import type { Context } from '../context.js';

async function probe(fn: () => Promise<number>): Promise<{ ok: boolean; count?: number; error?: string }> {
  try {
    return { ok: true, count: await fn() };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

const PASSWORD_SOURCE = {
  keychain: 'from the macOS Keychain',
  setting: 'set',
  none: 'missing',
} as const;

export const generalTools = [
  defineTool({
    name: 'test_connection',
    title: 'Connection and permissions',
    description:
      'Shows which services and permissions are enabled and, with test=true, tests the connection to each iCloud ' +
      'service (read-only). Use this first when something does not work.',
    service: 'general',
    access: 'read',
    idempotent: true,
    inputSchema: { test: z.boolean().optional().describe('Also test the connection to iCloud. Default true.') },
    handler: async (ctx: Context, args) => {
      const { config } = ctx;
      const result: Record<string, unknown> = {
        apple_id: config.appleId,
        mail_address: config.services.mail ? config.mailAddress : undefined,
        password: PASSWORD_SOURCE[config.passwordSource],
        timezone: config.timezone,
        services: Object.fromEntries(SERVICES.map((s) => [SERVICE_LABELS[s], config.services[s] ? 'on' : 'off'])),
        access: ACCESS_LEVEL_LABELS[config.accessLevel],
        send_mail: config.services.mail ? (config.mailSend ? 'on' : 'off') : undefined,
        allowed_recipients: config.mailSend
          ? config.recipients.allowAll
            ? ['*']
            : [...config.recipients.addresses, ...config.recipients.domains.map((d) => `@${d}`)]
          : undefined,
        download_folder: config.services.mail ? config.downloadDir : undefined,
        attachment_folder: config.services.mail ? config.attachmentSourceDir : undefined,
        warnings: config.warnings.length > 0 ? config.warnings : undefined,
      };
      if (args.test ?? true) {
        const tests: Record<string, unknown> = {};
        if (config.services.calendar) tests.calendar = await probe(() => ctx.calendar().ping());
        if (config.services.contacts) tests.contacts = await probe(() => ctx.contacts().ping());
        if (config.services.mail) tests.mail = await probe(() => ctx.mail().ping());
        result.connection = tests;
      }
      return result;
    },
  }),
];
