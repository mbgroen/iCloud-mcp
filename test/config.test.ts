import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig, parseRecipients, readBoolean, recipientAllowed, resolveAccessLevel } from '../src/config.js';
import { BASE_ENV, config } from './helpers.js';

describe('mapping switches to permissions', () => {
  it('everything off: no service, read only, no account needed', () => {
    const c = loadConfig({ ICLOUD_ENABLE_CALENDAR: 'false' });
    expect(c.services).toEqual({ calendar: false, contacts: false, mail: false });
    expect(c.accessLevel).toBe('read');
    expect(c.mailSend).toBe(false);
    expect(c.warnings).toEqual([]);
  });

  it('default: only Calendar on, read only', () => {
    const c = config();
    expect(c.services).toEqual({ calendar: true, contacts: false, mail: false });
    expect(c.accessLevel).toBe('read');
    expect(c.mailSend).toBe(false);
  });

  it('read only with all services on', () => {
    const c = config({ ICLOUD_ENABLE_CONTACTS: 'true', ICLOUD_ENABLE_MAIL: 'true' });
    expect(c.services).toEqual({ calendar: true, contacts: true, mail: true });
    expect(c.accessLevel).toBe('read');
  });

  it('read + write without deleting', () => {
    const c = config({ ICLOUD_ALLOW_WRITE: 'true', ICLOUD_ALLOW_DESTRUCTIVE: 'false' });
    expect(c.accessLevel).toBe('write');
    expect(c.warnings).toEqual([]);
  });

  it('full with both switches on', () => {
    expect(config({ ICLOUD_ALLOW_WRITE: 'true', ICLOUD_ALLOW_DESTRUCTIVE: 'true' }).accessLevel).toBe('full');
  });

  it('delete without write: ignored, with a warning', () => {
    const c = config({ ICLOUD_ALLOW_DESTRUCTIVE: 'true' });
    expect(c.accessLevel).toBe('read');
    expect(c.warnings.join(' ')).toMatch(/Allow irreversible actions/);
  });

  it('write/delete without any service enabled: warning', () => {
    const c = loadConfig({ ICLOUD_ENABLE_CALENDAR: 'false', ICLOUD_ALLOW_WRITE: 'true', ICLOUD_ALLOW_DESTRUCTIVE: 'true' });
    expect(c.warnings.join(' ')).toMatch(/no service is enabled/);
  });

  it('send without a recipient list: stays off, with a warning', () => {
    const c = config({ ICLOUD_ENABLE_MAIL: 'true', ICLOUD_ALLOW_MAIL_SEND: 'true' });
    expect(c.mailSend).toBe(false);
    expect(c.warnings.join(' ')).toMatch(/allowed recipients is empty/);
  });

  it('send without Mail enabled: stays off, with a warning', () => {
    const c = config({ ICLOUD_ALLOW_MAIL_SEND: 'true', ICLOUD_MAIL_ALLOWED_RECIPIENTS: 'a@b.com' });
    expect(c.mailSend).toBe(false);
    expect(c.warnings.join(' ')).toMatch(/Mail is not enabled/);
  });

  it('send with recipients and Mail on', () => {
    const c = config({ ICLOUD_ENABLE_MAIL: 'true', ICLOUD_ALLOW_MAIL_SEND: 'true', ICLOUD_MAIL_ALLOWED_RECIPIENTS: 'a@b.com, @work.com' });
    expect(c.mailSend).toBe(true);
    expect(c.recipients.addresses).toEqual(['a@b.com']);
    expect(c.recipients.domains).toEqual(['work.com']);
  });

  it('sending is independent of writing', () => {
    const c = config({ ICLOUD_ENABLE_MAIL: 'true', ICLOUD_ALLOW_MAIL_SEND: 'true', ICLOUD_MAIL_ALLOWED_RECIPIENTS: 'a@b.com' });
    expect(c.accessLevel).toBe('read');
    expect(c.mailSend).toBe(true);
  });

  it('settings Claude Desktop left unfilled count as empty', () => {
    const c = config({ ICLOUD_MAIL_ADDRESS: '${user_config.mail_address}', ICLOUD_ENABLE_CONTACTS: '${user_config.enable_contacts}' });
    expect(c.mailAddress).toBe('test@icloud.com');
    expect(c.services.contacts).toBe(false);
  });

  it('a typo never grants more rights', () => {
    expect(readBoolean('truthy', false)).toBe(false);
    expect(config({ ICLOUD_ALLOW_WRITE: 'yes please' }).accessLevel).toBe('read');
  });

  it('Apple ID and password are required once a service is on', () => {
    expect(() => loadConfig({ ICLOUD_APP_PASSWORD: 'abcdefghijkl' })).toThrow(ConfigError);
    expect(() => loadConfig({ ICLOUD_APPLE_ID: 'a@icloud.com' })).toThrow(/app-specific password/);
  });

  it('password from the Keychain when the setting is empty', () => {
    const c = loadConfig({ ICLOUD_APPLE_ID: 'a@icloud.com' }, (id) => (id === 'a@icloud.com' ? 'keychain-password' : undefined));
    expect(c.password).toBe('keychain-password');
    expect(c.passwordSource).toBe('keychain');
  });

  it('error messages do not contain the password', () => {
    try {
      loadConfig({ ...BASE_ENV, ICLOUD_APP_PASSWORD: 'Zq9!x' });
    } catch (error) {
      expect((error as Error).message).not.toContain('Zq9!x');
    }
  });

  it('an invalid time zone falls back to Europe/Amsterdam', () => {
    const c = config({ ICLOUD_TIMEZONE: 'Mars/Olympus' });
    expect(c.timezone).toBe('Europe/Amsterdam');
    expect(c.warnings.length).toBe(1);
  });

  it('levels', () => {
    expect(resolveAccessLevel(false, false)).toBe('read');
    expect(resolveAccessLevel(false, true)).toBe('read');
    expect(resolveAccessLevel(true, false)).toBe('write');
    expect(resolveAccessLevel(true, true)).toBe('full');
  });
});

describe('allowed recipients', () => {
  it('exact addresses, domains and invalid input', () => {
    const { policy, invalid } = parseRecipients('Jane@Example.com; @family.org, nonsense, *nope');
    expect(policy.addresses).toEqual(['jane@example.com']);
    expect(policy.domains).toEqual(['family.org']);
    expect(invalid).toEqual(['nonsense', '*nope']);
    expect(recipientAllowed(policy, 'JANE@example.com')).toBe(true);
    expect(recipientAllowed(policy, 'bob@family.org')).toBe(true);
    expect(recipientAllowed(policy, 'bob@sub.family.org')).toBe(false);
    expect(recipientAllowed(policy, 'other@example.com')).toBe(false);
  });

  it('* allows everyone, with a warning', () => {
    const c = config({ ICLOUD_ENABLE_MAIL: 'true', ICLOUD_ALLOW_MAIL_SEND: 'true', ICLOUD_MAIL_ALLOWED_RECIPIENTS: '*' });
    expect(c.mailSend).toBe(true);
    expect(recipientAllowed(c.recipients, 'anyone@any.where')).toBe(true);
    expect(c.warnings.join(' ')).toMatch(/any address/);
  });
});
