import { describe, expect, it, beforeAll } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertRecipientsAllowed, loadAttachments, plainAddresses } from '../src/tools/shared.js';
import { config } from './helpers.js';

let root: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'icloud-mcp-'));
  mkdirSync(join(root, 'docs'));
  mkdirSync(join(root, '.ssh'));
  writeFileSync(join(root, 'docs', 'quote.pdf'), 'pdf');
  writeFileSync(join(root, '.ssh', 'id_ed25519'), 'secret');
  symlinkSync(join(root, '.ssh', 'id_ed25519'), join(root, 'docs', 'link'));
  writeFileSync(join(tmpdir(), 'outside.txt'), 'x');
});

describe('attachments', () => {
  const cfg = () => config({ ICLOUD_ATTACHMENT_SOURCE_DIR: root });

  it('reads a file inside the folder', () => {
    const [a] = loadAttachments(cfg(), [{ path: 'docs/quote.pdf' }]);
    expect(a?.filename).toBe('quote.pdf');
    expect(a?.content.toString()).toBe('pdf');
  });

  it('refuses hidden folders, also through a symlink', () => {
    expect(() => loadAttachments(cfg(), [{ path: '.ssh/id_ed25519' }])).toThrow(/hidden/);
    expect(() => loadAttachments(cfg(), [{ path: 'docs/link' }])).toThrow(/hidden/);
  });

  it('refuses files outside the folder', () => {
    expect(() => loadAttachments(cfg(), [{ path: join(tmpdir(), 'outside.txt') }])).toThrow(/may only come from/);
    expect(() => loadAttachments(cfg(), [{ path: '../outside.txt' }])).toThrow();
  });

  it('base64 content', () => {
    const [a] = loadAttachments(cfg(), [{ name: 'a.txt', content_base64: Buffer.from('hi').toString('base64') }]);
    expect(a?.content.toString()).toBe('hi');
  });
});

describe('recipients', () => {
  const cfg = config({ ICLOUD_ENABLE_MAIL: 'true', ICLOUD_ALLOW_MAIL_SEND: 'true', ICLOUD_MAIL_ALLOWED_RECIPIENTS: 'jan@a.nl' });

  it('name with address', () => {
    expect(plainAddresses(['Jan <jan@a.nl>', 'b@c.nl, d@e.nl'])).toEqual(['jan@a.nl', 'b@c.nl', 'd@e.nl']);
  });

  it('refuses recipients not on the list, also in bcc', () => {
    expect(() => assertRecipientsAllowed(cfg, ['Jan <JAN@a.nl>'])).not.toThrow();
    expect(() => assertRecipientsAllowed(cfg, ['jan@a.nl', 'sneaky@x.com'])).toThrow(/sneaky@x.com/);
  });
});
