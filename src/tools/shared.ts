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

/** Plain addresses from entries like "Name <a@b.com>" or "a@b.com, c@d.com". */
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
  if (addresses.length === 0) throw new ToolError('Provide at least one recipient.');
  const refused = addresses.filter((address) => !recipientAllowed(config.recipients, address));
  if (refused.length > 0) {
    throw new ToolError(
      `Refused: ${refused.join(', ')} ${refused.length === 1 ? 'is' : 'are'} not on the list of allowed ` +
        'recipients. Change "Allowed recipients" in the extension settings, or save the message as a draft.',
    );
  }
}

export const attachmentSchema = z
  .object({
    path: z.string().optional().describe('Path to a file on this computer, for example ~/Documents/quote.pdf.'),
    name: z.string().optional().describe('File name in the email. Default the name of the file.'),
    content_base64: z.string().optional().describe('Content as base64, instead of a path.'),
    type: z.string().optional().describe('MIME type, for example application/pdf. Derived otherwise.'),
  })
  .describe('An attachment: give either "path" or "content_base64" (with "name").');

export type AttachmentArg = z.infer<typeof attachmentSchema>;

function isInside(child: string, parent: string): boolean {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Reads attachments. Files must lie inside the configured folder, and never in
 * a hidden folder or ~/Library, so an instruction hidden in an email cannot
 * make Claude mail out keys or app data.
 */
export function loadAttachments(config: Config, items: AttachmentArg[] | undefined): OutgoingAttachment[] {
  const result: OutgoingAttachment[] = [];
  let total = 0;
  for (const item of items ?? []) {
    let attachment: OutgoingAttachment;
    if (item.path && item.content_base64) throw new ToolError('Give either a path or content_base64 per attachment, not both.');
    if (item.path) {
      const expanded = item.path.startsWith('~/') ? resolve(homedir(), item.path.slice(2)) : item.path;
      const absolute = resolve(config.attachmentSourceDir, expanded);
      let real: string;
      try {
        real = realpathSync(absolute);
      } catch {
        throw new ToolError(`File not found: ${item.path}`);
      }
      const root = realpathSync(config.attachmentSourceDir);
      if (!isInside(real, root)) {
        throw new ToolError(`Attachments may only come from ${config.attachmentSourceDir} (setting "Attachment folder").`);
      }
      const parts = relative(root, real).split(sep);
      if (parts.some((part) => part.startsWith('.'))) {
        throw new ToolError('Files from hidden folders may not be sent as attachments.');
      }
      if (isInside(real, resolve(homedir(), 'Library'))) {
        throw new ToolError('Files from ~/Library may not be sent as attachments.');
      }
      const stat = statSync(real);
      if (!stat.isFile()) throw new ToolError(`Not a file: ${item.path}`);
      if (stat.size > MAX_MESSAGE_BYTES) throw new ToolError(`${basename(real)} is larger than 20 MB.`);
      attachment = { filename: safeFilename(item.name ?? basename(real)), content: readFileSync(real) };
    } else if (item.content_base64) {
      if (!item.name) throw new ToolError('An attachment with content_base64 needs a name.');
      const content = Buffer.from(item.content_base64, 'base64');
      if (content.length === 0) throw new ToolError(`Attachment ${item.name} is empty or not valid base64.`);
      attachment = { filename: safeFilename(item.name), content };
    } else {
      throw new ToolError('An attachment needs a path or content_base64.');
    }
    if (item.type) attachment.contentType = item.type;
    total += attachment.content.length;
    if (total > MAX_MESSAGE_BYTES * 0.73) {
      throw new ToolError('The attachments are too large together: iCloud accepts messages up to 20 MB (after encoding).');
    }
    result.push(attachment);
  }
  return result;
}

export const uidList = z
  .array(z.number().int().positive())
  .min(1)
  .max(100)
  .describe('UIDs of the messages, as returned by mail_search.');

export const folderParam = z.string().min(1).describe('Folder, for example INBOX. Use mail_list_folders for the names.');
