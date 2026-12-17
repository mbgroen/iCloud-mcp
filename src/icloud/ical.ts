/**
 * Reading and writing iCalendar (RFC 5545) data for CalDAV.
 *
 * ical.js does the parsing, recurrence expansion and serialisation (escaping
 * and line folding). Conversion between iCalendar times and instants goes
 * through Intl for IANA zones, so DST is right without a bundled zone
 * database. Written events carry a VTIMEZONE so every client agrees.
 */

import ICAL from 'ical.js';
import { tzlib_get_ical_block } from 'timezones-ical-library';
import { randomUUID } from 'node:crypto';
import {
  addDays,
  formatDate,
  formatInZone,
  isDateOnly,
  parseDateOnly,
  parseInstant,
  wallTime,
  zonedToDate,
  type WallTime,
} from './time.js';

type Time = InstanceType<typeof ICAL.Time>;
type Component = InstanceType<typeof ICAL.Component>;

export interface EventInfo {
  /** URL of the calendar object; use it to update or delete. */
  id: string;
  uid: string;
  kalender?: string;
  titel: string;
  start: string;
  eind: string;
  hele_dag: boolean;
  locatie?: string;
  beschrijving?: string;
  url?: string;
  terugkerend: boolean;
  herhaling?: string;
  /** For one occurrence of a recurring event: identifies that occurrence. */
  herhaling_id?: string;
  status?: string;
  /** Number of attendees; events with attendees are invitations. */
  deelnemers?: number;
  organisator?: string;
  herinneringen_minuten?: number[];
  /** True when the event does not block time (TRANSP:TRANSPARENT). */
  vrij?: boolean;
}

/** Start/end as instants, for free-time calculations. */
export interface Occurrence {
  info: EventInfo;
  start: Date;
  end: Date;
}

const ianaCache = new Map<string, boolean>();
function isIana(tz: string): boolean {
  let known = ianaCache.get(tz);
  if (known === undefined) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      known = true;
    } catch {
      known = false;
    }
    ianaCache.set(tz, known);
  }
  return known;
}

function timeWall(t: Time): WallTime {
  return { year: t.year, month: t.month, day: t.day, hour: t.hour, minute: t.minute, second: t.second };
}

/** Converts an iCalendar date-time to an instant. Floating times use `fallbackTz`. */
export function timeToDate(t: Time, fallbackTz: string): Date {
  const tzid = t.zone?.tzid ?? (t as unknown as { timezone?: string }).timezone;
  if (tzid === 'UTC' || tzid === 'Z') {
    return new Date(Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second));
  }
  if (tzid && tzid !== 'floating' && isIana(tzid)) return zonedToDate(timeWall(t), tzid);
  if (tzid && tzid !== 'floating' && t.zone && t.zone.tzid !== 'floating') return t.toJSDate();
  return zonedToDate(timeWall(t), fallbackTz);
}

const zonesRegistered = new WeakSet<Component>();

/** Makes the VTIMEZONEs of an object known, for zones Intl does not know. */
function registerZones(vcal: Component): void {
  if (zonesRegistered.has(vcal)) return;
  for (const vtz of vcal.getAllSubcomponents('vtimezone')) {
    const tzid = vtz.getFirstPropertyValue('tzid');
    if (typeof tzid === 'string' && !ICAL.TimezoneService.has(tzid)) {
      ICAL.TimezoneService.register(vtz);
    }
  }
  zonesRegistered.add(vcal);
}

export function parseCalendar(data: string): Component {
  const vcal = new ICAL.Component(ICAL.parse(data));
  registerZones(vcal);
  return vcal;
}

function textValue(component: Component, name: string): string | undefined {
  const value = component.getFirstPropertyValue(name);
  if (value === null || value === undefined) return undefined;
  const text = String(value).trim();
  return text === '' ? undefined : text;
}

function alarmMinutes(component: Component): number[] {
  const minutes: number[] = [];
  for (const alarm of component.getAllSubcomponents('valarm')) {
    const trigger = alarm.getFirstPropertyValue('trigger');
    if (trigger instanceof ICAL.Duration) {
      minutes.push(Math.round(-trigger.toSeconds() / 60));
    }
  }
  return minutes;
}

function formatTime(t: Time, tz: string, isEnd: boolean): string {
  if (t.isDate) {
    // All-day end is exclusive in iCalendar; show the last day itself.
    const day = { year: t.year, month: t.month, day: t.day };
    return formatDate(isEnd ? addDays(day, -1) : day);
  }
  return formatInZone(timeToDate(t, tz), tz);
}

function describe(
  component: Component,
  id: string,
  start: Time,
  end: Time,
  tz: string,
  recurring: boolean,
  recurrenceId?: Time,
): EventInfo {
  const rrule = component.getFirstPropertyValue('rrule');
  const attendees = component.getAllProperties('attendee').length;
  const organizer = textValue(component, 'organizer');
  const info: EventInfo = {
    id,
    uid: textValue(component, 'uid') ?? '',
    titel: textValue(component, 'summary') ?? '(geen titel)',
    start: formatTime(start, tz, false),
    eind: formatTime(end, tz, start.isDate),
    hele_dag: start.isDate,
    terugkerend: recurring,
  };
  const location = textValue(component, 'location');
  if (location) info.locatie = location;
  const description = textValue(component, 'description');
  if (description) info.beschrijving = description;
  const url = textValue(component, 'url');
  if (url) info.url = url;
  if (rrule) info.herhaling = rrule.toString();
  if (recurrenceId) info.herhaling_id = formatTime(recurrenceId, tz, false);
  const status = textValue(component, 'status');
  if (status) info.status = status;
  if (attendees > 0) info.deelnemers = attendees;
  if (organizer) info.organisator = organizer.replace(/^mailto:/i, '');
  const alarms = alarmMinutes(component);
  if (alarms.length > 0) info.herinneringen_minuten = alarms;
  if (textValue(component, 'transp')?.toUpperCase() === 'TRANSPARENT') info.vrij = true;
  return info;
}

function endOf(event: InstanceType<typeof ICAL.Event>): Time {
  const end = event.endDate;
  if (end) return end;
  const start = event.startDate.clone();
  if (start.isDate) start.day += 1;
  return start;
}

const MAX_ITERATIONS = 20_000;

/**
 * Lists the events in one calendar object. With a range, recurring events are
 * expanded to their occurrences inside it; without, each event is listed once.
 */
export function occurrences(
  data: string,
  id: string,
  tz: string,
  range?: { start: Date; end: Date },
): Occurrence[] {
  const vcal = parseCalendar(data);
  const vevents = vcal.getAllSubcomponents('vevent');
  const masters = vevents.filter((v) => !v.hasProperty('recurrence-id'));
  const exceptions = vevents.filter((v) => v.hasProperty('recurrence-id'));
  const result: Occurrence[] = [];

  const push = (component: Component, start: Time, end: Time, recurring: boolean, recurrenceId?: Time) => {
    const startDate = start.isDate
      ? zonedToDate({ year: start.year, month: start.month, day: start.day, hour: 0, minute: 0, second: 0 }, tz)
      : timeToDate(start, tz);
    const endDate = end.isDate
      ? zonedToDate({ year: end.year, month: end.month, day: end.day, hour: 0, minute: 0, second: 0 }, tz)
      : timeToDate(end, tz);
    if (range && (endDate <= range.start || startDate >= range.end)) {
      // Zero-length events at the range start still count.
      if (!(endDate.getTime() === startDate.getTime() && startDate >= range.start && startDate < range.end)) return;
    }
    result.push({
      info: describe(component, id, start, end, tz, recurring, recurrenceId),
      start: startDate,
      end: endDate,
    });
  };

  for (const master of masters) {
    const event = new ICAL.Event(master);
    if (!event.startDate) continue;
    if (!event.isRecurring() || !range) {
      push(master, event.startDate, endOf(event), event.isRecurring());
      continue;
    }
    for (const exception of exceptions) {
      if (textValue(exception, 'uid') === event.uid) event.relateException(exception);
    }
    const iterator = event.iterator();
    for (let i = 0; i < MAX_ITERATIONS; i++) {
      const next = iterator.next();
      if (!next) break;
      const details = event.getOccurrenceDetails(next);
      const start = details.startDate;
      if (!start) break;
      const startDate = start.isDate
        ? zonedToDate({ year: start.year, month: start.month, day: start.day, hour: 0, minute: 0, second: 0 }, tz)
        : timeToDate(start, tz);
      // The next occurrence starts after the range: stop (exceptions may move
      // a single occurrence, but never far enough to matter for listing).
      if (startDate.getTime() > range.end.getTime() + 7 * 86_400_000) break;
      const component = details.item?.component ?? master;
      push(component, start, details.endDate ?? start, true, details.recurrenceId);
    }
  }

  // Orphan exceptions (master missing from the object): list them as is.
  if (masters.length === 0) {
    for (const exception of exceptions) {
      const event = new ICAL.Event(exception);
      if (event.startDate) push(exception, event.startDate, endOf(event), true, event.recurrenceId);
    }
  }
  return result;
}

/** True when the object is a meeting: changing it would notify attendees. */
export function hasAttendees(data: string): boolean {
  const vcal = parseCalendar(data);
  return vcal.getAllSubcomponents('vevent').some((v) => v.getAllProperties('attendee').length > 0);
}

// ---------------------------------------------------------------- writing ---

export interface EventInput {
  titel?: string;
  start?: string;
  eind?: string;
  hele_dag?: boolean;
  locatie?: string;
  beschrijving?: string;
  url?: string;
  herhaling?: string;
  herinneringen_minuten?: number[];
}

/** VTIMEZONE for an IANA zone, with its TZID set to the zone's own name. */
function vtimezone(tz: string): Component | undefined {
  const result = tzlib_get_ical_block(tz);
  const block = Array.isArray(result) ? result[0] : undefined;
  if (!block) return undefined;
  const component = new ICAL.Component(ICAL.parse(block));
  component.updatePropertyWithValue('tzid', tz);
  component.removeAllProperties('x-lic-location');
  component.removeAllProperties('last-modified');
  return component;
}

function ensureZone(vcal: Component, tz: string): boolean {
  if (tz === 'UTC') return true;
  const present = vcal
    .getAllSubcomponents('vtimezone')
    .some((c) => c.getFirstPropertyValue('tzid') === tz);
  if (present) return true;
  const zone = vtimezone(tz);
  if (!zone) return false;
  // VTIMEZONE must come before the components that use it.
  const vevents = vcal.getAllSubcomponents('vevent');
  for (const v of vevents) vcal.removeSubcomponent(v);
  vcal.addSubcomponent(zone);
  for (const v of vevents) vcal.addSubcomponent(v);
  return true;
}

function setDateTime(component: Component, name: 'dtstart' | 'dtend', instant: Date, tz: string, zoned: boolean): void {
  component.removeAllProperties(name);
  const property = new ICAL.Property(name);
  if (zoned) {
    const w = wallTime(instant, tz);
    property.setParameter('tzid', tz);
    property.setValue(ICAL.Time.fromData({ ...w, isDate: false }));
  } else {
    property.setValue(ICAL.Time.fromJSDate(instant, true));
  }
  component.addProperty(property);
}

function setDate(component: Component, name: 'dtstart' | 'dtend', day: { year: number; month: number; day: number }): void {
  component.removeAllProperties(name);
  const property = new ICAL.Property(name);
  property.setValue(ICAL.Time.fromData({ ...day, isDate: true }));
  component.addProperty(property);
}

function setText(component: Component, name: string, value: string | undefined): void {
  if (value === undefined) return;
  component.removeAllProperties(name);
  if (value.trim() !== '') component.addPropertyWithValue(name, value);
}

function setAlarms(component: Component, minutes: number[] | undefined, title: string): void {
  if (minutes === undefined) return;
  for (const alarm of component.getAllSubcomponents('valarm')) component.removeSubcomponent(alarm);
  for (const value of minutes) {
    const alarm = new ICAL.Component('valarm');
    alarm.addPropertyWithValue('action', 'DISPLAY');
    alarm.addPropertyWithValue('description', title);
    const trigger = new ICAL.Property('trigger');
    trigger.setValue(ICAL.Duration.fromSeconds(-Math.round(value) * 60));
    alarm.addProperty(trigger);
    component.addSubcomponent(alarm);
  }
}

export function validateRrule(rrule: string): string {
  const trimmed = rrule.trim().replace(/^RRULE:/i, '');
  if (!/^FREQ=(SECONDLY|MINUTELY|HOURLY|DAILY|WEEKLY|MONTHLY|YEARLY)\b/i.test(trimmed)) {
    throw new Error(`Ongeldige herhaling "${rrule}". Gebruik een RRULE, bijvoorbeeld FREQ=WEEKLY;BYDAY=MO.`);
  }
  try {
    return ICAL.Recur.fromString(trimmed).toString();
  } catch {
    throw new Error(`Ongeldige herhaling "${rrule}".`);
  }
}

/** Resolves start/end arguments into concrete values. */
function applyTimes(
  component: Component,
  vcal: Component,
  input: { start?: string; eind?: string; hele_dag?: boolean },
  tz: string,
  previous?: { start: Date; end: Date; allDay: boolean; days: number },
): void {
  const allDay =
    input.hele_dag ?? (input.start !== undefined ? isDateOnly(input.start) : previous?.allDay ?? false);

  if (allDay) {
    const startDay = input.start
      ? parseDateOnly(input.start.slice(0, 10))
      : previous
        ? (() => {
            const w = wallTime(previous.start, tz);
            return { year: w.year, month: w.month, day: w.day };
          })()
        : undefined;
    if (!startDay) throw new Error('Geef een startdatum op.');
    const lastDay = input.eind
      ? parseDateOnly(input.eind.slice(0, 10))
      : addDays(startDay, Math.max((previous?.allDay ? previous.days : 1) - 1, 0));
    const endExclusive = addDays(lastDay, 1);
    if (Date.UTC(endExclusive.year, endExclusive.month - 1, endExclusive.day) <= Date.UTC(startDay.year, startDay.month - 1, startDay.day)) {
      throw new Error('De einddatum ligt voor de startdatum.');
    }
    setDate(component, 'dtstart', startDay);
    setDate(component, 'dtend', endExclusive);
    component.removeAllProperties('duration');
    return;
  }

  const start = input.start ? parseInstant(input.start, tz) : previous?.start;
  if (!start) throw new Error('Geef een starttijd op.');
  let end: Date;
  if (input.eind) end = parseInstant(input.eind, tz);
  else if (previous && !previous.allDay) end = new Date(start.getTime() + (previous.end.getTime() - previous.start.getTime()));
  else end = new Date(start.getTime() + 60 * 60 * 1000);
  if (end <= start) throw new Error('De eindtijd moet na de starttijd liggen.');

  const zoned = ensureZone(vcal, tz);
  setDateTime(component, 'dtstart', start, tz, zoned);
  setDateTime(component, 'dtend', end, tz, zoned);
  component.removeAllProperties('duration');
}

function stamp(component: Component): void {
  const now = ICAL.Time.fromJSDate(new Date(), true);
  component.updatePropertyWithValue('dtstamp', now);
  component.updatePropertyWithValue('last-modified', now);
}

/** Builds a new calendar object. Returns the UID and the iCalendar text. */
export function buildEvent(input: EventInput, tz: string): { uid: string; ics: string } {
  if (!input.titel?.trim()) throw new Error('Geef een titel op.');
  if (!input.start) throw new Error('Geef een start op.');
  const uid = randomUUID().toUpperCase();
  const vcal = new ICAL.Component(['vcalendar', [], []]);
  vcal.updatePropertyWithValue('prodid', '-//mbgroen//icloud-mcp//NL');
  vcal.updatePropertyWithValue('version', '2.0');
  vcal.updatePropertyWithValue('calscale', 'GREGORIAN');
  const vevent = new ICAL.Component('vevent');
  vcal.addSubcomponent(vevent);
  vevent.addPropertyWithValue('uid', uid);
  vevent.addPropertyWithValue('created', ICAL.Time.fromJSDate(new Date(), true));
  stamp(vevent);
  vevent.addPropertyWithValue('sequence', 0);
  setText(vevent, 'summary', input.titel);
  applyTimes(vevent, vcal, input, tz);
  setText(vevent, 'location', input.locatie);
  setText(vevent, 'description', input.beschrijving);
  setText(vevent, 'url', input.url);
  if (input.herhaling) vevent.addPropertyWithValue('rrule', ICAL.Recur.fromString(validateRrule(input.herhaling)));
  setAlarms(vevent, input.herinneringen_minuten, input.titel);
  return { uid, ics: vcal.toString() };
}

function masterOf(vcal: Component): Component {
  const vevents = vcal.getAllSubcomponents('vevent');
  const master = vevents.find((v) => !v.hasProperty('recurrence-id')) ?? vevents[0];
  if (!master) throw new Error('Dit agenda-item bevat geen afspraak.');
  return master;
}

/** Applies changes to an existing object (the whole series for recurring events). */
export function updateEvent(data: string, changes: EventInput, tz: string): string {
  const vcal = parseCalendar(data);
  const master = masterOf(vcal);
  const event = new ICAL.Event(master);
  if (changes.start !== undefined || changes.eind !== undefined || changes.hele_dag !== undefined) {
    const start = event.startDate;
    const end = endOf(event);
    const previous = {
      allDay: start.isDate,
      start: start.isDate
        ? zonedToDate({ year: start.year, month: start.month, day: start.day, hour: 0, minute: 0, second: 0 }, tz)
        : timeToDate(start, tz),
      end: end.isDate
        ? zonedToDate({ year: end.year, month: end.month, day: end.day, hour: 0, minute: 0, second: 0 }, tz)
        : timeToDate(end, tz),
      days: start.isDate ? Math.max(Math.round(end.subtractDate(start).toSeconds() / 86400), 1) : 1,
    };
    applyTimes(master, vcal, changes, tz, previous);
  }
  setText(master, 'summary', changes.titel);
  setText(master, 'location', changes.locatie);
  setText(master, 'description', changes.beschrijving);
  setText(master, 'url', changes.url);
  if (changes.herhaling !== undefined) {
    master.removeAllProperties('rrule');
    if (changes.herhaling.trim() !== '') {
      master.addPropertyWithValue('rrule', ICAL.Recur.fromString(validateRrule(changes.herhaling)));
    }
  }
  setAlarms(master, changes.herinneringen_minuten, changes.titel ?? textValue(master, 'summary') ?? '');
  const sequence = Number(master.getFirstPropertyValue('sequence') ?? 0);
  master.updatePropertyWithValue('sequence', Number.isFinite(sequence) ? sequence + 1 : 1);
  stamp(master);
  return vcal.toString();
}

/**
 * Removes one occurrence of a recurring event by adding an EXDATE.
 * `occurrence` is the `herhaling_id` from the search results.
 */
export function excludeOccurrence(data: string, occurrence: string, tz: string): string {
  const vcal = parseCalendar(data);
  const master = masterOf(vcal);
  if (!master.hasProperty('rrule')) throw new Error('Deze afspraak is niet terugkerend.');
  const dtstart = master.getFirstProperty('dtstart');
  const start = dtstart?.getFirstValue() as Time | undefined;
  if (!dtstart || !start) throw new Error('De afspraak heeft geen begintijd.');

  const exdate = new ICAL.Property('exdate');
  let matches: (t: Time) => boolean;
  if (start.isDate) {
    const day = parseDateOnly(occurrence.slice(0, 10));
    exdate.setValue(ICAL.Time.fromData({ ...day, isDate: true }));
    matches = (t) => t.year === day.year && t.month === day.month && t.day === day.day;
  } else {
    const instant = parseInstant(occurrence, tz);
    const tzid = dtstart.getParameter('tzid');
    const zone = typeof tzid === 'string' ? tzid : undefined;
    if (start.zone?.tzid === 'UTC') {
      exdate.setValue(ICAL.Time.fromJSDate(instant, true));
    } else {
      const wallZone = zone && isIana(zone) ? zone : tz;
      if (zone) exdate.setParameter('tzid', zone);
      exdate.setValue(ICAL.Time.fromData({ ...wallTime(instant, wallZone), isDate: false }));
    }
    matches = (t) => Math.abs(timeToDate(t, tz).getTime() - instant.getTime()) < 1000;
  }
  master.addProperty(exdate);

  // Drop an override of that occurrence, if there is one.
  for (const v of vcal.getAllSubcomponents('vevent')) {
    const rid = v.getFirstPropertyValue('recurrence-id') as Time | null;
    if (rid && matches(rid)) vcal.removeSubcomponent(v);
  }
  const sequence = Number(master.getFirstPropertyValue('sequence') ?? 0);
  master.updatePropertyWithValue('sequence', Number.isFinite(sequence) ? sequence + 1 : 1);
  stamp(master);
  return vcal.toString();
}
