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

describe('registration per profile', () => {
  it('tool names are unique and snake_case', () => {
    const all = ALL_TOOLS.map((t) => t.name);
    expect(new Set(all).size).toBe(all.length);
    for (const name of all) expect(name).toMatch(/^[a-z]+(_[a-z]+)*$/);
  });

  it('everything off: only test_connection', () => {
    expect(names(config({ ICLOUD_ENABLE_CALENDAR: 'false' }))).toEqual(['test_connection']);
  });

  it('default: calendar read', () => {
    expect(names(config())).toEqual(
      ['calendar_find_free_time', 'calendar_get_event', 'calendar_list_calendars', 'calendar_search_events', 'test_connection'].sort(),
    );
  });

  it('read shows no writing tool at all', () => {
    const c = config({ ICLOUD_ENABLE_CONTACTS: 'true', ICLOUD_ENABLE_MAIL: 'true' });
    for (const t of toolsFor(c)) {
      expect(t.access).toBe('read');
      expect(t.sends).not.toBe(true);
    }
  });

  it('write without delete: no destructive tools, but drafts and reply as draft', () => {
    const c = config({ ICLOUD_ENABLE_CONTACTS: 'true', ICLOUD_ENABLE_MAIL: 'true', ICLOUD_ALLOW_WRITE: 'true' });
    const list = names(c);
    expect(list).toContain('calendar_create_event');
    expect(list).toContain('mail_trash');
    expect(list).toContain('mail_create_draft');
    expect(list).toContain('mail_reply');
    expect(list).not.toContain('calendar_delete_event');
    expect(list).not.toContain('mail_delete_permanently');
    expect(list).not.toContain('mail_delete_folder');
    expect(list).not.toContain('mail_send');
    // A reply without as_draft would send: refused.
    expect(denyReason(tool('mail_reply'), { as_draft: false }, c)).toMatch(/sending is off/);
    expect(denyReason(tool('mail_reply'), { as_draft: true }, c)).toBeUndefined();
  });

  it('send without write: send and reply, but no drafts', () => {
    const c = config({ ICLOUD_ENABLE_MAIL: 'true', ICLOUD_ALLOW_MAIL_SEND: 'true', ICLOUD_MAIL_ALLOWED_RECIPIENTS: 'a@b.com' });
    const list = names(c);
    expect(list).toContain('mail_send');
    expect(list).toContain('mail_reply');
    expect(list).not.toContain('mail_create_draft');
    expect(denyReason(tool('mail_reply'), { as_draft: true }, c)).toMatch(/Allow writing/);
  });

  it('send without a recipient list: no send tools', () => {
    const c = config({ ICLOUD_ENABLE_MAIL: 'true', ICLOUD_ALLOW_MAIL_SEND: 'true' });
    expect(names(c).filter((n) => /send|reply|forward/.test(n))).toEqual([]);
  });

  it('full: all tools of the enabled services', () => {
    const c = config({
      ICLOUD_ENABLE_CONTACTS: 'true',
      ICLOUD_ENABLE_MAIL: 'true',
      ICLOUD_ALLOW_WRITE: 'true',
      ICLOUD_ALLOW_DESTRUCTIVE: 'true',
      ICLOUD_ALLOW_MAIL_SEND: 'true',
      ICLOUD_MAIL_ALLOWED_RECIPIENTS: 'a@b.com',
    });
    expect(names(c)).toEqual(ALL_TOOLS.map((t) => t.name).sort());
  });

  it('service off: a direct call is refused too', () => {
    const c = config({ ICLOUD_ALLOW_WRITE: 'true' });
    expect(denyReason(tool('contacts_create'), {}, c)).toMatch(/Contacts is turned off/);
    expect(denyReason(tool('calendar_delete_event'), {}, c)).toMatch(/Allow irreversible actions/);
  });

  it('confirmation for sending and permanent deletion, not for drafts', () => {
    expect(needsConfirmation(tool('mail_send'), {})).toBe(true);
    expect(needsConfirmation(tool('mail_reply'), { as_draft: true })).toBe(false);
    expect(needsConfirmation(tool('mail_delete_permanently'), {})).toBe(true);
    expect(needsConfirmation(tool('calendar_create_event'), {})).toBe(false);
  });
});
