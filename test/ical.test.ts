import { describe, expect, it } from 'vitest';
import { buildEvent, excludeOccurrence, hasAttendees, occurrences, updateEvent } from '../src/icloud/ical.js';

const TZ = 'Europe/Amsterdam';
const range = (a: string, b: string) => ({ start: new Date(a), end: new Date(b) });

describe('iCalendar', () => {
  it('creates an event with TZID and VTIMEZONE', () => {
    const { ics, uid } = buildEvent({ title: 'Dentist; check-up', start: '2026-12-18T10:00', location: 'Utrecht, NL' }, TZ);
    expect(uid).toMatch(/^[0-9A-F-]{36}$/);
    expect(ics).toContain('BEGIN:VTIMEZONE');
    expect(ics).toContain('TZID:Europe/Amsterdam');
    expect(ics).toContain('DTSTART;TZID=Europe/Amsterdam:20261218T100000');
    expect(ics).toContain('DTEND;TZID=Europe/Amsterdam:20261218T110000');
    expect(ics).toContain('SUMMARY:Dentist\\; check-up');
    const [event] = occurrences(ics, 'id', TZ);
    expect(event?.info.start).toBe('2026-12-18T10:00:00+01:00');
    expect(event?.info.location).toBe('Utrecht, NL');
  });

  it('all day: end is the last day itself', () => {
    const { ics } = buildEvent({ title: 'Holiday', start: '2026-07-01', end: '2026-07-03' }, TZ);
    expect(ics).toContain('DTSTART;VALUE=DATE:20260701');
    expect(ics).toContain('DTEND;VALUE=DATE:20260704');
    const [event] = occurrences(ics, 'id', TZ);
    expect(event?.info).toMatchObject({ all_day: true, start: '2026-07-01', end: '2026-07-03' });
  });

  it('a recurring event keeps its local time across the DST change', () => {
    const { ics } = buildEvent({ title: 'Meeting', start: '2026-03-23T09:00', recurrence: 'FREQ=WEEKLY;COUNT=3' }, TZ);
    const list = occurrences(ics, 'id', TZ, range('2026-03-01T00:00:00Z', '2026-04-30T00:00:00Z'));
    expect(list.map((o) => o.info.start)).toEqual([
      '2026-03-23T09:00:00+01:00',
      '2026-03-30T09:00:00+02:00',
      '2026-04-06T09:00:00+02:00',
    ]);
    expect(list[1]?.info.occurrence_id).toBe('2026-03-30T09:00:00+02:00');
  });

  it('deleting one occurrence with EXDATE', () => {
    const { ics } = buildEvent({ title: 'Meeting', start: '2026-03-23T09:00', recurrence: 'FREQ=WEEKLY;COUNT=3' }, TZ);
    const updated = excludeOccurrence(ics, '2026-03-30T09:00:00+02:00', TZ);
    expect(updated).toContain('EXDATE;TZID=Europe/Amsterdam:20260330T090000');
    const list = occurrences(updated, 'id', TZ, range('2026-03-01T00:00:00Z', '2026-04-30T00:00:00Z'));
    expect(list.length).toBe(2);
  });

  it('updating keeps the duration and leaves other fields alone', () => {
    const { ics } = buildEvent({ title: 'Lunch', start: '2026-12-18T12:00', end: '2026-12-18T13:30', description: 'With Jane' }, TZ);
    const updated = updateEvent(ics, { start: '2026-12-19T12:30' }, TZ);
    const [event] = occurrences(updated, 'id', TZ);
    expect(event?.info).toMatchObject({ start: '2026-12-19T12:30:00+01:00', end: '2026-12-19T14:00:00+01:00', description: 'With Jane' });
    expect(updated).toContain('SEQUENCE:1');
  });

  it('alerts', () => {
    const { ics } = buildEvent({ title: 'X', start: '2026-12-18T10:00', alarm_minutes: [15, 1440] }, TZ);
    const [event] = occurrences(ics, 'id', TZ);
    expect(event?.info.alarm_minutes).toEqual([15, 1440]);
  });

  it('recognizes invitations and reads UTC and floating times', () => {
    const data = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:a', 'DTSTAMP:20260101T000000Z',
      'DTSTART:20260115T090000Z', 'DTEND:20260115T100000Z', 'SUMMARY:Meeting',
      'ORGANIZER:mailto:boss@work.com', 'ATTENDEE:mailto:test@icloud.com', 'END:VEVENT',
      'BEGIN:VEVENT', 'UID:b', 'DTSTAMP:20260101T000000Z', 'DTSTART:20260115T090000', 'SUMMARY:Floating', 'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    expect(hasAttendees(data)).toBe(true);
    const list = occurrences(data, 'id', TZ);
    expect(list[0]?.info).toMatchObject({ start: '2026-01-15T10:00:00+01:00', attendees: 1, organizer: 'boss@work.com' });
    expect(list[1]?.info.start).toBe('2026-01-15T09:00:00+01:00');
  });

  it('refuses an invalid recurrence', () => {
    expect(() => buildEvent({ title: 'X', start: '2026-12-18T10:00', recurrence: 'every week' }, TZ)).toThrow(/recurrence/);
  });
});
