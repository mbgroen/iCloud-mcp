import { describe, expect, it } from 'vitest';
import { applyContact, contactInfo, groupInfo, newCard, newGroup, parseCard, serializeCard, updateGroup } from '../src/icloud/vcard.js';

const APPLE = [
  'BEGIN:VCARD',
  'VERSION:3.0',
  'PRODID:-//Apple Inc.//iPhone OS 18.0//EN',
  'N:Smith;Pete;;;',
  'FN:Pete Smith',
  'ORG:Bakery Smith;Sales',
  'item1.EMAIL;type=INTERNET;type=pref:pete@bakery.com',
  'item1.X-ABLabel:_$!<Other>!$_',
  'TEL;type=CELL;type=VOICE;type=pref:+31 6 12345678',
  'item2.ADR;type=HOME;type=pref:;;1 Main Street;Utrecht;;3511 AA;Netherlands',
  'item2.X-ABADR:nl',
  'NOTE:Line 1\\nLine 2\\, with comma',
  'PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQSkZJRgABAQAAAQABAAD',
  ' /2wBDAAgGBgcGBQgHBwcJCQgKDA',
  'UID:1234-ABCD',
  'END:VCARD',
].join('\r\n');

describe('vCard', () => {
  it('reads an Apple card', () => {
    const info = contactInfo(APPLE, 'url');
    expect(info).toMatchObject({
      name: 'Pete Smith',
      first_name: 'Pete',
      last_name: 'Smith',
      organization: 'Bakery Smith',
      department: 'Sales',
      note: 'Line 1\nLine 2, with comma',
      uid: '1234-ABCD',
    });
    expect(info.emails).toEqual([{ value: 'pete@bakery.com', label: 'other' }]);
    expect(info.phones).toEqual([{ value: '+31 6 12345678', label: 'mobile' }]);
    expect(info.addresses[0]).toMatchObject({ label: 'home', street: '1 Main Street', city: 'Utrecht', postal_code: '3511 AA' });
  });

  it('updating keeps the photo and unknown fields', () => {
    const updated = serializeCard(applyContact(parseCard(APPLE), { phones: [{ value: '030-1234567', label: 'work' }], first_name: 'Peter' }));
    expect(updated.replace(/\r\n /g, '')).toContain('PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDA');
    expect(updated).toContain('item1.X-ABLabel:_$!<Other>!$_');
    expect(updated).toContain('item1.EMAIL');
    const info = contactInfo(updated, 'url');
    expect(info.name).toBe('Peter Smith');
    expect(info.phones).toEqual([{ value: '030-1234567', label: 'work' }]);
  });

  it('clearing a list also removes its labels', () => {
    const updated = serializeCard(applyContact(parseCard(APPLE), { emails: [] }));
    expect(updated).not.toContain('EMAIL');
    expect(updated).not.toContain('item1.X-ABLabel');
    expect(updated).toContain('item2.X-ABADR');
  });

  it('new contact', () => {
    const { vcf, uid } = newCard({ organization: 'ACME', emails: [{ value: 'info@acme.com', label: 'work' }] });
    expect(vcf).toContain(`UID:${uid}`);
    expect(vcf).toContain('FN:ACME');
    expect(vcf).toContain('X-ABSHOWAS:COMPANY');
    expect(contactInfo(vcf, 'x').emails).toEqual([{ value: 'info@acme.com', label: 'work' }]);
  });

  it('long lines are folded and read back', () => {
    const note = 'é'.repeat(200);
    const { vcf } = newCard({ first_name: 'A', note: note });
    expect(vcf.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    expect(contactInfo(vcf, 'x').note).toBe(note);
  });

  it('groups', () => {
    const { vcf } = newGroup('Family');
    const withMembers = updateGroup(vcf, { add: ['AAA', 'BBB', 'AAA'] });
    expect(groupInfo(withMembers, 'g').members).toEqual(['AAA', 'BBB']);
    const removed = updateGroup(withMembers, { remove: ['aaa'], name: 'Household' });
    expect(groupInfo(removed, 'g')).toMatchObject({ name: 'Household', members: ['BBB'] });
  });

  it('refuses a contact without a name', () => {
    expect(() => newCard({ note: 'x' })).toThrow(/name/);
  });
});
