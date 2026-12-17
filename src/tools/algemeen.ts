/**
 * General tools, available whatever is switched on.
 */

import { z } from 'zod';
import { defineTool } from './types.js';
import { ACCESS_LEVEL_LABELS, SERVICES, SERVICE_LABELS } from '../config.js';
import type { Context } from '../context.js';

async function probe(fn: () => Promise<number>): Promise<{ ok: boolean; aantal?: number; fout?: string }> {
  try {
    return { ok: true, aantal: await fn() };
  } catch (error) {
    return { ok: false, fout: error instanceof Error ? error.message : String(error) };
  }
}

export const algemeenTools = [
  defineTool({
    name: 'verbinding_testen',
    title: 'Verbinding en rechten',
    description:
      'Toont welke diensten en rechten aan staan, en test met test=true de verbinding met iCloud per dienst ' +
      '(alleen lezen). Gebruik dit eerst als iets niet werkt.',
    service: 'algemeen',
    access: 'lezen',
    idempotent: true,
    inputSchema: { test: z.boolean().optional().describe('Ook de verbinding met iCloud testen. Standaard true.') },
    handler: async (ctx: Context, args) => {
      const { config } = ctx;
      const result: Record<string, unknown> = {
        apple_id: config.appleId,
        mailadres: config.services.mail ? config.mailAddress : undefined,
        wachtwoord: config.passwordSource === 'keychain' ? 'uit de macOS-sleutelhanger' : config.passwordSource === 'instelling' ? 'ingesteld' : 'ontbreekt',
        tijdzone: config.timezone,
        diensten: Object.fromEntries(SERVICES.map((s) => [SERVICE_LABELS[s], config.services[s] ? 'aan' : 'uit'])),
        rechten: ACCESS_LEVEL_LABELS[config.accessLevel],
        mail_verzenden: config.services.mail ? (config.mailSend ? 'aan' : 'uit') : undefined,
        toegestane_ontvangers: config.mailSend
          ? config.recipients.allowAll
            ? ['*']
            : [...config.recipients.addresses, ...config.recipients.domains.map((d) => `@${d}`)]
          : undefined,
        downloadmap: config.services.mail ? config.downloadDir : undefined,
        map_voor_bijlagen: config.services.mail ? config.attachmentSourceDir : undefined,
        waarschuwingen: config.warnings.length > 0 ? config.warnings : undefined,
      };
      if (args.test ?? true) {
        const tests: Record<string, unknown> = {};
        if (config.services.agenda) tests.agenda = await probe(() => ctx.calendar().ping());
        if (config.services.contacten) tests.contacten = await probe(() => ctx.contacts().ping());
        if (config.services.mail) tests.mail = await probe(() => ctx.mail().ping());
        result.verbinding = tests;
      }
      return result;
    },
  }),
];
