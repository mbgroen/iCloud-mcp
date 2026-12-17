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
  writeFileSync(join(root, 'docs', 'offerte.pdf'), 'pdf');
  writeFileSync(join(root, '.ssh', 'id_ed25519'), 'geheim');
  symlinkSync(join(root, '.ssh', 'id_ed25519'), join(root, 'docs', 'link'));
  writeFileSync(join(tmpdir(), 'buiten.txt'), 'x');
});

describe('bijlagen', () => {
  const cfg = () => config({ ICLOUD_ATTACHMENT_SOURCE_DIR: root });

  it('leest een bestand binnen de map', () => {
    const [a] = loadAttachments(cfg(), [{ pad: 'docs/offerte.pdf' }]);
    expect(a?.filename).toBe('offerte.pdf');
    expect(a?.content.toString()).toBe('pdf');
  });

  it('weigert verborgen mappen, ook via een symlink', () => {
    expect(() => loadAttachments(cfg(), [{ pad: '.ssh/id_ed25519' }])).toThrow(/verborgen/);
    expect(() => loadAttachments(cfg(), [{ pad: 'docs/link' }])).toThrow(/verborgen/);
  });

  it('weigert bestanden buiten de map', () => {
    expect(() => loadAttachments(cfg(), [{ pad: join(tmpdir(), 'buiten.txt') }])).toThrow(/alleen uit/);
    expect(() => loadAttachments(cfg(), [{ pad: '../buiten.txt' }])).toThrow();
  });

  it('base64-inhoud', () => {
    const [a] = loadAttachments(cfg(), [{ naam: 'a.txt', inhoud_base64: Buffer.from('hoi').toString('base64') }]);
    expect(a?.content.toString()).toBe('hoi');
  });
});

describe('ontvangers', () => {
  const cfg = config({ ICLOUD_ENABLE_MAIL: 'true', ICLOUD_ALLOW_MAIL_SEND: 'true', ICLOUD_MAIL_ALLOWED_RECIPIENTS: 'jan@a.nl' });

  it('naam met adres', () => {
    expect(plainAddresses(['Jan <jan@a.nl>', 'b@c.nl, d@e.nl'])).toEqual(['jan@a.nl', 'b@c.nl', 'd@e.nl']);
  });

  it('weigert ontvangers die niet op de lijst staan, ook in bcc', () => {
    expect(() => assertRecipientsAllowed(cfg, ['Jan <JAN@a.nl>'])).not.toThrow();
    expect(() => assertRecipientsAllowed(cfg, ['jan@a.nl', 'stiekem@x.nl'])).toThrow(/stiekem@x.nl/);
  });
});
