import { describe, expect, it } from 'vitest';
import { buildEvent, excludeOccurrence, hasAttendees, occurrences, updateEvent } from '../src/icloud/ical.js';

const TZ = 'Europe/Amsterdam';
const range = (a: string, b: string) => ({ start: new Date(a), end: new Date(b) });

describe('iCalendar', () => {
  it('maakt een afspraak met TZID en VTIMEZONE', () => {
    const { ics, uid } = buildEvent({ titel: 'Tandarts; controle', start: '2026-12-18T10:00', locatie: 'Utrecht, NL' }, TZ);
    expect(uid).toMatch(/^[0-9A-F-]{36}$/);
    expect(ics).toContain('BEGIN:VTIMEZONE');
    expect(ics).toContain('TZID:Europe/Amsterdam');
    expect(ics).toContain('DTSTART;TZID=Europe/Amsterdam:20261218T100000');
    expect(ics).toContain('DTEND;TZID=Europe/Amsterdam:20261218T110000');
    expect(ics).toContain('SUMMARY:Tandarts\\; controle');
    const [event] = occurrences(ics, 'id', TZ);
    expect(event?.info.start).toBe('2026-12-18T10:00:00+01:00');
    expect(event?.info.locatie).toBe('Utrecht, NL');
  });

  it('hele dag: eind is de laatste dag zelf', () => {
    const { ics } = buildEvent({ titel: 'Vakantie', start: '2026-07-01', eind: '2026-07-03' }, TZ);
    expect(ics).toContain('DTSTART;VALUE=DATE:20260701');
    expect(ics).toContain('DTEND;VALUE=DATE:20260704');
    const [event] = occurrences(ics, 'id', TZ);
    expect(event?.info).toMatchObject({ hele_dag: true, start: '2026-07-01', eind: '2026-07-03' });
  });

  it('terugkerende afspraak blijft op dezelfde lokale tijd over de zomertijdwissel', () => {
    const { ics } = buildEvent({ titel: 'Overleg', start: '2026-03-23T09:00', herhaling: 'FREQ=WEEKLY;COUNT=3' }, TZ);
    const list = occurrences(ics, 'id', TZ, range('2026-03-01T00:00:00Z', '2026-04-30T00:00:00Z'));
    expect(list.map((o) => o.info.start)).toEqual([
      '2026-03-23T09:00:00+01:00',
      '2026-03-30T09:00:00+02:00',
      '2026-04-06T09:00:00+02:00',
    ]);
    expect(list[1]?.info.herhaling_id).toBe('2026-03-30T09:00:00+02:00');
  });

  it('één keer verwijderen met EXDATE', () => {
    const { ics } = buildEvent({ titel: 'Overleg', start: '2026-03-23T09:00', herhaling: 'FREQ=WEEKLY;COUNT=3' }, TZ);
    const updated = excludeOccurrence(ics, '2026-03-30T09:00:00+02:00', TZ);
    expect(updated).toContain('EXDATE;TZID=Europe/Amsterdam:20260330T090000');
    const list = occurrences(updated, 'id', TZ, range('2026-03-01T00:00:00Z', '2026-04-30T00:00:00Z'));
    expect(list.length).toBe(2);
  });

  it('bijwerken houdt de duur en laat andere velden staan', () => {
    const { ics } = buildEvent({ titel: 'Lunch', start: '2026-12-18T12:00', eind: '2026-12-18T13:30', beschrijving: 'Met Jan' }, TZ);
    const updated = updateEvent(ics, { start: '2026-12-19T12:30' }, TZ);
    const [event] = occurrences(updated, 'id', TZ);
    expect(event?.info).toMatchObject({ start: '2026-12-19T12:30:00+01:00', eind: '2026-12-19T14:00:00+01:00', beschrijving: 'Met Jan' });
    expect(updated).toContain('SEQUENCE:1');
  });

  it('meldingen', () => {
    const { ics } = buildEvent({ titel: 'X', start: '2026-12-18T10:00', herinneringen_minuten: [15, 1440] }, TZ);
    const [event] = occurrences(ics, 'id', TZ);
    expect(event?.info.herinneringen_minuten).toEqual([15, 1440]);
  });

  it('herkent uitnodigingen en leest UTC- en floating tijden', () => {
    const data = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:a', 'DTSTAMP:20260101T000000Z',
      'DTSTART:20260115T090000Z', 'DTEND:20260115T100000Z', 'SUMMARY:Meeting',
      'ORGANIZER:mailto:baas@werk.nl', 'ATTENDEE:mailto:test@icloud.com', 'END:VEVENT',
      'BEGIN:VEVENT', 'UID:b', 'DTSTAMP:20260101T000000Z', 'DTSTART:20260115T090000', 'SUMMARY:Floating', 'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    expect(hasAttendees(data)).toBe(true);
    const list = occurrences(data, 'id', TZ);
    expect(list[0]?.info).toMatchObject({ start: '2026-01-15T10:00:00+01:00', deelnemers: 1, organisator: 'baas@werk.nl' });
    expect(list[1]?.info.start).toBe('2026-01-15T09:00:00+01:00');
  });

  it('weigert een ongeldige herhaling', () => {
    expect(() => buildEvent({ titel: 'X', start: '2026-12-18T10:00', herhaling: 'elke week' }, TZ)).toThrow(/herhaling/);
  });
});
