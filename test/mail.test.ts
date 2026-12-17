import { describe, expect, it } from 'vitest';
import { simpleParser } from 'mailparser';
import { MailStore, safeFilename } from '../src/icloud/mail.js';

describe('mail samenstellen (offline)', () => {
  const store = new MailStore('test@icloud.com', 'nep-wachtwoord-123');

  it('bericht met bijlage, cc, en bcc niet in de kopregels', async () => {
    const { raw, messageId } = await store.compose(
      {
        to: ['Jan <jan@voorbeeld.nl>'],
        cc: ['piet@voorbeeld.nl'],
        bcc: ['geheim@voorbeeld.nl'],
        subject: 'Offerte – één',
        text: 'Hoi Jan,\n\nZie bijlage.',
        attachments: [{ filename: 'offerte.pdf', content: Buffer.from('%PDF-1.4'), contentType: 'application/pdf' }],
        inReplyTo: '<abc@x>',
        references: ['<abc@x>'],
      },
      'test@icloud.com',
      false,
    );
    const parsed = await simpleParser(raw);
    expect(parsed.subject).toBe('Offerte – één');
    expect(parsed.messageId).toBe(messageId);
    expect(parsed.inReplyTo).toBe('<abc@x>');
    expect(parsed.attachments[0]?.filename).toBe('offerte.pdf');
    expect(raw.toString()).not.toContain('geheim@voorbeeld.nl');
    expect(raw.toString()).not.toContain('nep-wachtwoord-123');
  });

  it('concept bewaart bcc', async () => {
    const { raw } = await store.compose({ to: [], bcc: ['b@c.nl'], subject: 's', text: 't' }, 'test@icloud.com', true);
    expect(raw.toString()).toContain('b@c.nl');
  });

  it('weigert berichten boven 20 MB', async () => {
    const big = Buffer.alloc(16 * 1024 * 1024, 1);
    await expect(
      store.compose({ to: ['a@b.nl'], subject: 's', text: 't', attachments: [{ filename: 'x.bin', content: big }] }, 'test@icloud.com', false),
    ).rejects.toThrow(/20 MB/);
  });

  it('veilige bestandsnamen', () => {
    expect(safeFilename('../../.ssh/id_rsa')).toBe('id_rsa');
    expect(safeFilename('.verborgen')).toBe('verborgen');
    expect(safeFilename('a:b?.pdf')).toBe('a_b_.pdf');
    expect(safeFilename('')).toBe('bijlage');
  });
});
