import { describe, expect, it } from 'vitest';
import { formatInZone, parseInstant } from '../src/icloud/time.js';

const TZ = 'Europe/Amsterdam';

describe('time', () => {
  it('local time in winter and summer', () => {
    expect(parseInstant('2026-01-15T10:00', TZ).toISOString()).toBe('2026-01-15T09:00:00.000Z');
    expect(parseInstant('2026-07-15T10:00', TZ).toISOString()).toBe('2026-07-15T08:00:00.000Z');
  });

  it('around the DST change', () => {
    expect(parseInstant('2026-03-29T03:30', TZ).toISOString()).toBe('2026-03-29T01:30:00.000Z');
    expect(parseInstant('2026-10-25T01:30', TZ).toISOString()).toBe('2026-10-24T23:30:00.000Z');
  });

  it('an explicit offset wins', () => {
    expect(parseInstant('2026-01-15T10:00:00Z', TZ).toISOString()).toBe('2026-01-15T10:00:00.000Z');
    expect(parseInstant('2026-01-15T10:00+05:00', TZ).toISOString()).toBe('2026-01-15T05:00:00.000Z');
  });

  it('display with offset', () => {
    expect(formatInZone(new Date('2026-07-15T08:00:00Z'), TZ)).toBe('2026-07-15T10:00:00+02:00');
    expect(formatInZone(new Date('2026-01-15T09:00:00Z'), TZ)).toBe('2026-01-15T10:00:00+01:00');
  });

  it('invalid input', () => {
    expect(() => parseInstant('tomorrow', TZ)).toThrow(/Invalid/);
    expect(() => parseInstant('2026-02-30', TZ)).toThrow(/Invalid/);
  });
});
