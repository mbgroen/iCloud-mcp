/**
 * Helpers shared by the tool definitions: recipient checks and loading files
 * to attach.
 */

import { realpathSync, statSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import addressparser from 'nodemailer/lib/addressparser';
import { recipientAllowed, type Config } from '../config.js';
import { MAX_MESSAGE_BYTES, safeFilename, type OutgoingAttachment } from '../icloud/mail.js';

export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolError';
  }
}

/** Plain addresses from entries like "Naam <a@b.nl>" or "a@b.nl, c@d.nl". */
export function plainAddresses(entries: string[] | undefined): string[] {
  const result: string[] = [];
  for (const entry of entries ?? []) {
    const parsed = addressparser(entry, { flatten: true }) as { address?: string }[];
    for (const item of parsed) {
      if (item.address) result.push(item.address.trim());
    }
  }
  return result;
}

/** Throws when any recipient is not on the allowlist. */
export function assertRecipientsAllowed(config: Config, entries: string[]): void {
  const addresses = plainAddresses(entries);
  if (addresses.length === 0) throw new ToolError('Geef minstens één ontvanger op.');
  const refused = addresses.filter((address) => !recipientAllowed(config.recipients, address));
  if (refused.length > 0) {
    throw new ToolError(
      `Geweigerd: ${refused.join(', ')} ${refused.length === 1 ? 'staat' : 'staan'} niet op de lijst met ` +
        'toegestane ontvangers. Pas "Toegestane ontvangers" aan in de instellingen van de extensie, ' +
        'of sla het bericht op als concept.',
    );
  }
}

export const attachmentSchema = z
  .object({
    pad: z.string().optional().describe('Pad naar een bestand op deze Mac, bijvoorbeeld ~/Documents/offerte.pdf.'),
    naam: z.string().optional().describe('Bestandsnaam in de mail. Standaard de naam van het bestand.'),
    inhoud_base64: z.string().optional().describe('Inhoud als base64, in plaats van een pad.'),
    type: z.string().optional().describe('MIME-type, bijvoorbeeld application/pdf. Wordt anders afgeleid.'),
  })
  .describe('Een bijlage: geef óf "pad" óf "inhoud_base64" (met "naam").');

export type AttachmentArg = z.infer<typeof attachmentSchema>;

function isInside(child: string, parent: string): boolean {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Reads attachments. Files must lie inside the configured folder, and never in
 * a hidden folder or ~/Library, so an instruction hidden in an e-mail cannot
 * make Claude mail out keys or app data.
 */
export function loadAttachments(config: Config, items: AttachmentArg[] | undefined): OutgoingAttachment[] {
  const result: OutgoingAttachment[] = [];
  let total = 0;
  for (const item of items ?? []) {
    let attachment: OutgoingAttachment;
    if (item.pad && item.inhoud_base64) throw new ToolError('Geef per bijlage óf een pad óf inhoud_base64, niet allebei.');
    if (item.pad) {
      const expanded = item.pad.startsWith('~/') ? resolve(homedir(), item.pad.slice(2)) : item.pad;
      const absolute = resolve(config.attachmentSourceDir, expanded);
      let real: string;
      try {
        real = realpathSync(absolute);
      } catch {
        throw new ToolError(`Bestand niet gevonden: ${item.pad}`);
      }
      const root = realpathSync(config.attachmentSourceDir);
      if (!isInside(real, root)) {
        throw new ToolError(`Bijlagen mogen alleen uit ${config.attachmentSourceDir} komen (instelling "Map voor bijlagen").`);
      }
      const parts = relative(root, real).split(sep);
      if (parts.some((part) => part.startsWith('.'))) {
        throw new ToolError('Bestanden uit verborgen mappen mogen niet als bijlage worden verstuurd.');
      }
      if (isInside(real, resolve(homedir(), 'Library'))) {
        throw new ToolError('Bestanden uit ~/Library mogen niet als bijlage worden verstuurd.');
      }
      const stat = statSync(real);
      if (!stat.isFile()) throw new ToolError(`Geen bestand: ${item.pad}`);
      if (stat.size > MAX_MESSAGE_BYTES) throw new ToolError(`${basename(real)} is groter dan 20 MB.`);
      attachment = { filename: safeFilename(item.naam ?? basename(real)), content: readFileSync(real) };
    } else if (item.inhoud_base64) {
      if (!item.naam) throw new ToolError('Een bijlage met inhoud_base64 heeft een naam nodig.');
      const content = Buffer.from(item.inhoud_base64, 'base64');
      if (content.length === 0) throw new ToolError(`Bijlage ${item.naam} is leeg of geen geldige base64.`);
      attachment = { filename: safeFilename(item.naam), content };
    } else {
      throw new ToolError('Een bijlage heeft een pad of inhoud_base64 nodig.');
    }
    if (item.type) attachment.contentType = item.type;
    total += attachment.content.length;
    if (total > MAX_MESSAGE_BYTES * 0.73) {
      throw new ToolError('De bijlagen zijn samen te groot: iCloud accepteert berichten tot 20 MB (na codering).');
    }
    result.push(attachment);
  }
  return result;
}

export const uidList = z
  .array(z.number().int().positive())
  .min(1)
  .max(100)
  .describe('UIDs van de berichten, zoals mail_zoeken ze teruggeeft.');

export const folderParam = z.string().min(1).describe('Map, bijvoorbeeld INBOX. Gebruik mail_mappen voor de namen.');
