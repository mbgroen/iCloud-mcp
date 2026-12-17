import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig, parseRecipients, readBoolean, recipientAllowed, resolveAccessLevel } from '../src/config.js';
import { BASE_ENV, config } from './helpers.js';

describe('omzetting van schakelaars naar rechten', () => {
  it('alles uit: geen dienst, alleen lezen, geen account nodig', () => {
    const c = loadConfig({ ICLOUD_ENABLE_CALENDAR: 'false' });
    expect(c.services).toEqual({ agenda: false, contacten: false, mail: false });
    expect(c.accessLevel).toBe('lezen');
    expect(c.mailSend).toBe(false);
    expect(c.warnings).toEqual([]);
  });

  it('standaard: alleen Agenda aan, alleen lezen', () => {
    const c = config();
    expect(c.services).toEqual({ agenda: true, contacten: false, mail: false });
    expect(c.accessLevel).toBe('lezen');
    expect(c.mailSend).toBe(false);
  });

  it('alleen lezen met alle diensten aan', () => {
    const c = config({ ICLOUD_ENABLE_CONTACTS: 'true', ICLOUD_ENABLE_MAIL: 'true' });
    expect(c.services).toEqual({ agenda: true, contacten: true, mail: true });
    expect(c.accessLevel).toBe('lezen');
  });

  it('lezen + schrijven zonder verwijderen', () => {
    const c = config({ ICLOUD_ALLOW_WRITE: 'true', ICLOUD_ALLOW_DESTRUCTIVE: 'false' });
    expect(c.accessLevel).toBe('schrijven');
    expect(c.warnings).toEqual([]);
  });

  it('volledig met beide schakelaars aan', () => {
    expect(config({ ICLOUD_ALLOW_WRITE: 'true', ICLOUD_ALLOW_DESTRUCTIVE: 'true' }).accessLevel).toBe('volledig');
  });

  it('verwijderen zonder schrijven: genegeerd, met waarschuwing', () => {
    const c = config({ ICLOUD_ALLOW_DESTRUCTIVE: 'true' });
    expect(c.accessLevel).toBe('lezen');
    expect(c.warnings.join(' ')).toMatch(/Onomkeerbare acties/);
  });

  it('schrijven/verwijderen zonder dat een dienst aan staat: waarschuwing', () => {
    const c = loadConfig({ ICLOUD_ENABLE_CALENDAR: 'false', ICLOUD_ALLOW_WRITE: 'true', ICLOUD_ALLOW_DESTRUCTIVE: 'true' });
    expect(c.warnings.join(' ')).toMatch(/geen dienst ingeschakeld/);
  });

  it('verzenden zonder ontvangerslijst: blijft uit, met waarschuwing', () => {
    const c = config({ ICLOUD_ENABLE_MAIL: 'true', ICLOUD_ALLOW_MAIL_SEND: 'true' });
    expect(c.mailSend).toBe(false);
    expect(c.warnings.join(' ')).toMatch(/toegestane ontvangers is leeg/);
  });

  it('verzenden zonder dat Mail aan staat: blijft uit, met waarschuwing', () => {
    const c = config({ ICLOUD_ALLOW_MAIL_SEND: 'true', ICLOUD_MAIL_ALLOWED_RECIPIENTS: 'a@b.nl' });
    expect(c.mailSend).toBe(false);
    expect(c.warnings.join(' ')).toMatch(/Mail is niet ingeschakeld/);
  });

  it('verzenden met ontvangers en Mail aan', () => {
    const c = config({ ICLOUD_ENABLE_MAIL: 'true', ICLOUD_ALLOW_MAIL_SEND: 'true', ICLOUD_MAIL_ALLOWED_RECIPIENTS: 'a@b.nl, @werk.nl' });
    expect(c.mailSend).toBe(true);
    expect(c.recipients.addresses).toEqual(['a@b.nl']);
    expect(c.recipients.domains).toEqual(['werk.nl']);
  });

  it('verzenden staat los van schrijven', () => {
    const c = config({ ICLOUD_ENABLE_MAIL: 'true', ICLOUD_ALLOW_MAIL_SEND: 'true', ICLOUD_MAIL_ALLOWED_RECIPIENTS: 'a@b.nl' });
    expect(c.accessLevel).toBe('lezen');
    expect(c.mailSend).toBe(true);
  });

  it('niet ingevulde instellingen van Claude Desktop tellen als leeg', () => {
    const c = config({ ICLOUD_MAIL_ADDRESS: '${user_config.mail_address}', ICLOUD_ENABLE_CONTACTS: '${user_config.enable_contacts}' });
    expect(c.mailAddress).toBe('test@icloud.com');
    expect(c.services.contacten).toBe(false);
  });

  it('een tikfout geeft nooit meer rechten', () => {
    expect(readBoolean('waar', false)).toBe(false);
    expect(config({ ICLOUD_ALLOW_WRITE: 'yes please' }).accessLevel).toBe('lezen');
  });

  it('Apple ID en wachtwoord zijn verplicht zodra een dienst aan staat', () => {
    expect(() => loadConfig({ ICLOUD_APP_PASSWORD: 'abcdefghijkl' })).toThrow(ConfigError);
    expect(() => loadConfig({ ICLOUD_APPLE_ID: 'a@icloud.com' })).toThrow(/app-specifiek wachtwoord/);
  });

  it('wachtwoord uit de sleutelhanger als de instelling leeg is', () => {
    const c = loadConfig({ ICLOUD_APPLE_ID: 'a@icloud.com' }, (id) => (id === 'a@icloud.com' ? 'sleutel-wachtwoord' : undefined));
    expect(c.password).toBe('sleutel-wachtwoord');
    expect(c.passwordSource).toBe('keychain');
  });

  it('foutmeldingen bevatten het wachtwoord niet', () => {
    try {
      loadConfig({ ...BASE_ENV, ICLOUD_APP_PASSWORD: 'Zq9!x' });
    } catch (error) {
      expect((error as Error).message).not.toContain('Zq9!x');
    }
  });

  it('ongeldige tijdzone valt terug op Europe/Amsterdam', () => {
    const c = config({ ICLOUD_TIMEZONE: 'Mars/Olympus' });
    expect(c.timezone).toBe('Europe/Amsterdam');
    expect(c.warnings.length).toBe(1);
  });

  it('niveaus', () => {
    expect(resolveAccessLevel(false, false)).toBe('lezen');
    expect(resolveAccessLevel(false, true)).toBe('lezen');
    expect(resolveAccessLevel(true, false)).toBe('schrijven');
    expect(resolveAccessLevel(true, true)).toBe('volledig');
  });
});

describe('toegestane ontvangers', () => {
  it('exacte adressen, domeinen en ongeldige invoer', () => {
    const { policy, invalid } = parseRecipients('Jan@Example.com; @familie.nl, onzin, *nope');
    expect(policy.addresses).toEqual(['jan@example.com']);
    expect(policy.domains).toEqual(['familie.nl']);
    expect(invalid).toEqual(['onzin', '*nope']);
    expect(recipientAllowed(policy, 'JAN@example.com')).toBe(true);
    expect(recipientAllowed(policy, 'piet@familie.nl')).toBe(true);
    expect(recipientAllowed(policy, 'piet@sub.familie.nl')).toBe(false);
    expect(recipientAllowed(policy, 'ander@example.com')).toBe(false);
  });

  it('* staat alles toe, met waarschuwing', () => {
    const c = config({ ICLOUD_ENABLE_MAIL: 'true', ICLOUD_ALLOW_MAIL_SEND: 'true', ICLOUD_MAIL_ALLOWED_RECIPIENTS: '*' });
    expect(c.mailSend).toBe(true);
    expect(recipientAllowed(c.recipients, 'wie@dan.ook')).toBe(true);
    expect(c.warnings.join(' ')).toMatch(/elk adres/);
  });
});
