import { describe, expect, it } from 'vitest';
import { simpleParser } from 'mailparser';
import { MailStore, safeFilename } from '../src/icloud/mail.js';

describe('composing mail (offline)', () => {
  const store = new MailStore('test@icloud.com', 'fake-password-123');

  it('message with attachment and cc, bcc not in the headers', async () => {
    const { raw, messageId } = await store.compose(
      {
        to: ['Jane <jane@example.com>'],
        cc: ['bob@example.com'],
        bcc: ['hidden@example.com'],
        subject: 'Quote – café',
        text: 'Hi Jane,\n\nSee attachment.',
        attachments: [{ filename: 'quote.pdf', content: Buffer.from('%PDF-1.4'), contentType: 'application/pdf' }],
        inReplyTo: '<abc@x>',
        references: ['<abc@x>'],
      },
      'test@icloud.com',
      false,
    );
    const parsed = await simpleParser(raw);
    expect(parsed.subject).toBe('Quote – café');
    expect(parsed.messageId).toBe(messageId);
    expect(parsed.inReplyTo).toBe('<abc@x>');
    expect(parsed.attachments[0]?.filename).toBe('quote.pdf');
    expect(raw.toString()).not.toContain('hidden@example.com');
    expect(raw.toString()).not.toContain('fake-password-123');
  });

  it('a draft keeps bcc', async () => {
    const { raw } = await store.compose({ to: [], bcc: ['b@c.com'], subject: 's', text: 't' }, 'test@icloud.com', true);
    expect(raw.toString()).toContain('b@c.com');
  });

  it('refuses messages over 20 MB', async () => {
    const big = Buffer.alloc(16 * 1024 * 1024, 1);
    await expect(
      store.compose({ to: ['a@b.com'], subject: 's', text: 't', attachments: [{ filename: 'x.bin', content: big }] }, 'test@icloud.com', false),
    ).rejects.toThrow(/20 MB/);
  });

  it('safe file names', () => {
    expect(safeFilename('../../.ssh/id_rsa')).toBe('id_rsa');
    expect(safeFilename('.hidden')).toBe('hidden');
    expect(safeFilename('a:b?.pdf')).toBe('a_b_.pdf');
    expect(safeFilename('')).toBe('attachment');
  });
});
