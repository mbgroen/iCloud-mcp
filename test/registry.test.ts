import { describe, expect, it } from 'vitest';
import { ALL_TOOLS } from '../src/tools/index.js';
import { denyReason, needsConfirmation, toolsFor } from '../src/server.js';
import { config } from './helpers.js';

const names = (c: ReturnType<typeof config>) => toolsFor(c).map((t) => t.name).sort();
const tool = (name: string) => {
  const found = ALL_TOOLS.find((t) => t.name === name);
  if (!found) throw new Error(name);
  return found;
};

describe('registratie per profiel', () => {
  it('tool-namen zijn uniek en snake_case', () => {
    const all = ALL_TOOLS.map((t) => t.name);
    expect(new Set(all).size).toBe(all.length);
    for (const name of all) expect(name).toMatch(/^[a-z]+(_[a-z]+)*$/);
  });

  it('alles uit: alleen verbinding_testen', () => {
    expect(names(config({ ICLOUD_ENABLE_CALENDAR: 'false' }))).toEqual(['verbinding_testen']);
  });

  it('standaard: agenda lezen', () => {
    expect(names(config())).toEqual(
      ['afspraak_ophalen', 'afspraken_zoeken', 'agenda_lijst', 'verbinding_testen', 'vrije_tijd_zoeken'].sort(),
    );
  });

  it('lezen laat geen enkele schrijvende tool zien', () => {
    const c = config({ ICLOUD_ENABLE_CONTACTS: 'true', ICLOUD_ENABLE_MAIL: 'true' });
    for (const t of toolsFor(c)) {
      expect(t.access).toBe('lezen');
      expect(t.sends).not.toBe(true);
    }
  });

  it('schrijven zonder verwijderen: geen destructieve tools, wel concepten en beantwoorden als concept', () => {
    const c = config({ ICLOUD_ENABLE_CONTACTS: 'true', ICLOUD_ENABLE_MAIL: 'true', ICLOUD_ALLOW_WRITE: 'true' });
    const list = names(c);
    expect(list).toContain('afspraak_aanmaken');
    expect(list).toContain('mail_naar_prullenbak');
    expect(list).toContain('mail_concept_maken');
    expect(list).toContain('mail_beantwoorden');
    expect(list).not.toContain('afspraak_verwijderen');
    expect(list).not.toContain('mail_definitief_verwijderen');
    expect(list).not.toContain('mail_map_verwijderen');
    expect(list).not.toContain('mail_verzenden');
    // Reply without als_concept would send: refused.
    expect(denyReason(tool('mail_beantwoorden'), { als_concept: false }, c)).toMatch(/verzenden staat uit/);
    expect(denyReason(tool('mail_beantwoorden'), { als_concept: true }, c)).toBeUndefined();
  });

  it('verzenden zonder schrijven: verzenden en beantwoorden, maar geen concepten', () => {
    const c = config({ ICLOUD_ENABLE_MAIL: 'true', ICLOUD_ALLOW_MAIL_SEND: 'true', ICLOUD_MAIL_ALLOWED_RECIPIENTS: 'a@b.nl' });
    const list = names(c);
    expect(list).toContain('mail_verzenden');
    expect(list).toContain('mail_beantwoorden');
    expect(list).not.toContain('mail_concept_maken');
    expect(denyReason(tool('mail_beantwoorden'), { als_concept: true }, c)).toMatch(/Schrijven toestaan/);
  });

  it('verzenden zonder ontvangerslijst: geen verzendtools', () => {
    const c = config({ ICLOUD_ENABLE_MAIL: 'true', ICLOUD_ALLOW_MAIL_SEND: 'true' });
    expect(names(c).filter((n) => /verzenden|beantwoorden|doorsturen/.test(n))).toEqual([]);
  });

  it('volledig: alle tools van ingeschakelde diensten', () => {
    const c = config({
      ICLOUD_ENABLE_CONTACTS: 'true',
      ICLOUD_ENABLE_MAIL: 'true',
      ICLOUD_ALLOW_WRITE: 'true',
      ICLOUD_ALLOW_DESTRUCTIVE: 'true',
      ICLOUD_ALLOW_MAIL_SEND: 'true',
      ICLOUD_MAIL_ALLOWED_RECIPIENTS: 'a@b.nl',
    });
    expect(names(c)).toEqual(ALL_TOOLS.map((t) => t.name).sort());
  });

  it('dienst uit: aanroep wordt ook bij directe aanroep geweigerd', () => {
    const c = config({ ICLOUD_ALLOW_WRITE: 'true' });
    expect(denyReason(tool('contact_aanmaken'), {}, c)).toMatch(/Contacten staat uit/);
    expect(denyReason(tool('afspraak_verwijderen'), {}, c)).toMatch(/Onomkeerbare acties/);
  });

  it('bevestiging bij verzenden en definitief verwijderen, niet bij concepten', () => {
    expect(needsConfirmation(tool('mail_verzenden'), {})).toBe(true);
    expect(needsConfirmation(tool('mail_beantwoorden'), { als_concept: true })).toBe(false);
    expect(needsConfirmation(tool('mail_definitief_verwijderen'), {})).toBe(true);
    expect(needsConfirmation(tool('afspraak_aanmaken'), {})).toBe(false);
  });
});
