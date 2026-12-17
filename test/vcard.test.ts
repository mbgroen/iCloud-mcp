import { describe, expect, it } from 'vitest';
import { applyContact, contactInfo, groupInfo, newCard, newGroup, parseCard, serializeCard, updateGroup } from '../src/icloud/vcard.js';

const APPLE = [
  'BEGIN:VCARD',
  'VERSION:3.0',
  'PRODID:-//Apple Inc.//iPhone OS 18.0//EN',
  'N:Jansen;Piet;;;',
  'FN:Piet Jansen',
  'ORG:Bakkerij Jansen;Verkoop',
  'item1.EMAIL;type=INTERNET;type=pref:piet@bakkerij.nl',
  'item1.X-ABLabel:_$!<Other>!$_',
  'TEL;type=CELL;type=VOICE;type=pref:+31 6 12345678',
  'item2.ADR;type=HOME;type=pref:;;Dorpsstraat 1;Utrecht;;3511 AA;Nederland',
  'item2.X-ABADR:nl',
  'NOTE:Regel 1\\nRegel 2\\, met komma',
  'PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQSkZJRgABAQAAAQABAAD',
  ' /2wBDAAgGBgcGBQgHBwcJCQgKDA',
  'UID:1234-ABCD',
  'END:VCARD',
].join('\r\n');

describe('vCard', () => {
  it('leest een Apple-kaart', () => {
    const info = contactInfo(APPLE, 'url');
    expect(info).toMatchObject({
      naam: 'Piet Jansen',
      voornaam: 'Piet',
      achternaam: 'Jansen',
      organisatie: 'Bakkerij Jansen',
      afdeling: 'Verkoop',
      notitie: 'Regel 1\nRegel 2, met komma',
      uid: '1234-ABCD',
    });
    expect(info.emails).toEqual([{ waarde: 'piet@bakkerij.nl', type: 'other' }]);
    expect(info.telefoons).toEqual([{ waarde: '+31 6 12345678', type: 'mobiel' }]);
    expect(info.adressen[0]).toMatchObject({ type: 'thuis', straat: 'Dorpsstraat 1', plaats: 'Utrecht', postcode: '3511 AA' });
  });

  it('bijwerken behoudt foto en onbekende velden', () => {
    const updated = serializeCard(applyContact(parseCard(APPLE), { telefoons: [{ waarde: '030-1234567', type: 'werk' }], voornaam: 'Pieter' }));
    expect(updated.replace(/\r\n /g, '')).toContain('PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDA');
    expect(updated).toContain('item1.X-ABLabel:_$!<Other>!$_');
    expect(updated).toContain('item1.EMAIL');
    const info = contactInfo(updated, 'url');
    expect(info.naam).toBe('Pieter Jansen');
    expect(info.telefoons).toEqual([{ waarde: '030-1234567', type: 'werk' }]);
  });

  it('lijst leegmaken haalt ook bijbehorende labels weg', () => {
    const updated = serializeCard(applyContact(parseCard(APPLE), { emails: [] }));
    expect(updated).not.toContain('EMAIL');
    expect(updated).not.toContain('item1.X-ABLabel');
    expect(updated).toContain('item2.X-ABADR');
  });

  it('nieuw contact', () => {
    const { vcf, uid } = newCard({ organisatie: 'ACME', emails: [{ waarde: 'info@acme.nl', type: 'werk' }] });
    expect(vcf).toContain(`UID:${uid}`);
    expect(vcf).toContain('FN:ACME');
    expect(vcf).toContain('X-ABSHOWAS:COMPANY');
    expect(contactInfo(vcf, 'x').emails).toEqual([{ waarde: 'info@acme.nl', type: 'werk' }]);
  });

  it('lange regels worden gevouwen en weer gelezen', () => {
    const note = 'é'.repeat(200);
    const { vcf } = newCard({ voornaam: 'A', notitie: note });
    expect(vcf.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    expect(contactInfo(vcf, 'x').notitie).toBe(note);
  });

  it('groepen', () => {
    const { vcf } = newGroup('Familie');
    const withMembers = updateGroup(vcf, { toevoegen: ['AAA', 'BBB', 'AAA'] });
    expect(groupInfo(withMembers, 'g').leden).toEqual(['AAA', 'BBB']);
    const removed = updateGroup(withMembers, { verwijderen: ['aaa'], naam: 'Gezin' });
    expect(groupInfo(removed, 'g')).toMatchObject({ naam: 'Gezin', leden: ['BBB'] });
  });

  it('weigert een contact zonder naam', () => {
    expect(() => newCard({ notitie: 'x' })).toThrow(/naam/);
  });
});
