/**
 * Calendar tools (CalDAV).
 *
 * Events are identified by the URL of their calendar object (`id`). One
 * occurrence of a recurring event is identified by `id` plus `occurrence_id`.
 */

import { z } from 'zod';
import { defineTool } from './types.js';
import { ToolError } from './shared.js';
import { CalendarStore } from '../icloud/dav.js';
import {
  buildEvent,
  excludeOccurrence,
  hasAttendees,
  occurrences,
  updateEvent,
  type Occurrence,
} from '../icloud/ical.js';
import { formatInZone, parseInstant, wallTime, zonedToDate } from '../icloud/time.js';
import type { Context } from '../context.js';

const DAY = 86_400_000;

function range(ctx: Context, from?: string, to?: string, defaultDays = 7) {
  const tz = ctx.config.timezone;
  const start = from ? parseInstant(from, tz) : (() => {
    const w = wallTime(new Date(), tz);
    return zonedToDate({ ...w, hour: 0, minute: 0, second: 0 }, tz);
  })();
  // A date alone as end means "up to and including that day".
  const end = to
    ? /^\d{4}-\d{2}-\d{2}$/.test(to.trim())
      ? new Date(parseInstant(to, tz).getTime() + DAY)
      : parseInstant(to, tz)
    : new Date(start.getTime() + defaultDays * DAY);
  if (end <= start) throw new ToolError('"to" must be after "from".');
  if (end.getTime() - start.getTime() > 400 * DAY) throw new ToolError('Search a period of at most about one year.');
  return { start, end };
}

async function collect(ctx: Context, start: Date, end: Date, calendarName?: string): Promise<Occurrence[]> {
  const store = ctx.calendar();
  const calendars = calendarName ? [await store.findCalendar(calendarName)] : await store.listCalendars();
  const all: Occurrence[] = [];
  await Promise.all(
    calendars.map(async (calendar) => {
      const objects = await store.objectsInRange(calendar, start, end);
      const name = CalendarStore.summary(calendar).name;
      for (const object of objects) {
        if (typeof object.data !== 'string') continue;
        try {
          for (const occurrence of occurrences(object.data, object.url, ctx.config.timezone, { start, end })) {
            occurrence.info.calendar = name;
            all.push(occurrence);
          }
        } catch {
          // One unreadable object must not hide the rest of the calendar.
        }
      }
    }),
  );
  return all.sort((a, b) => a.start.getTime() - b.start.getTime());
}

const eventFields = {
  title: z.string().min(1).max(500).optional().describe('Title of the event.'),
  start: z
    .string()
    .optional()
    .describe('Start. Local time such as 2026-12-18T10:00, or a date only (2026-12-18) for an all-day event.'),
  end: z
    .string()
    .optional()
    .describe('End, in the same form. For all-day events the last day itself. Default one hour after the start.'),
  all_day: z.boolean().optional().describe('True for an all-day event.'),
  location: z.string().max(1000).optional().describe('Location. Empty text removes it.'),
  description: z.string().max(20_000).optional().describe('Notes. Empty text removes them.'),
  url: z.string().max(2000).optional().describe('Link for the event.'),
  recurrence: z
    .string()
    .optional()
    .describe('Recurrence as an RRULE, for example FREQ=WEEKLY;BYDAY=MO or FREQ=MONTHLY;COUNT=6. Empty = no repeat.'),
  alarm_minutes: z
    .array(z.number().int().min(0).max(40_320))
    .max(5)
    .optional()
    .describe('Alerts, in minutes before the start, for example [15, 1440]. An empty list removes them.'),
};

export const calendarTools = [
  defineTool({
    name: 'calendar_list_calendars',
    title: 'List calendars',
    description: 'Lists the iCloud calendars with their name and id.',
    service: 'calendar',
    access: 'read',
    idempotent: true,
    inputSchema: {},
    handler: async (ctx) => {
      const calendars = await ctx.calendar().listCalendars();
      return { calendars: calendars.map((c) => CalendarStore.summary(c)) };
    },
  }),

  defineTool({
    name: 'calendar_search_events',
    title: 'Search events',
    description:
      'Finds events in a period, in all calendars or in one. Recurring events are returned as separate ' +
      'occurrences, each with an occurrence_id. Times are in the configured time zone.',
    service: 'calendar',
    access: 'read',
    idempotent: true,
    inputSchema: {
      from: z.string().optional().describe('Start of the period (date or date+time). Default today.'),
      to: z.string().optional().describe('End of the period. A date counts up to and including that day. Default 7 days after "from".'),
      calendar: z.string().optional().describe('Name or id of one calendar. Default all calendars.'),
      text: z.string().optional().describe('Only events with this text in the title, location or notes.'),
      max: z.number().int().min(1).max(500).optional().describe('Maximum number of results, default 100.'),
    },
    handler: async (ctx, args) => {
      const { start, end } = range(ctx, args.from, args.to);
      let found = await collect(ctx, start, end, args.calendar);
      if (args.text) {
        const needle = args.text.toLowerCase();
        found = found.filter((o) =>
          [o.info.title, o.info.location, o.info.description].some((v) => v?.toLowerCase().includes(needle)),
        );
      }
      const max = args.max ?? 100;
      return {
        period: { from: formatInZone(start, ctx.config.timezone), to: formatInZone(end, ctx.config.timezone) },
        total: found.length,
        events: found.slice(0, max).map((o) => o.info),
        truncated: found.length > max,
      };
    },
  }),

  defineTool({
    name: 'calendar_get_event',
    title: 'Get event',
    description: 'Gets one event with all details. For a recurring event you get the series itself.',
    service: 'calendar',
    access: 'read',
    idempotent: true,
    inputSchema: { id: z.string().min(1).describe('Event id, from calendar_search_events.') },
    handler: async (ctx, args) => {
      const { calendar, object } = await ctx.calendar().getObject(args.id);
      const events = occurrences(object.data as string, object.url, ctx.config.timezone);
      const name = CalendarStore.summary(calendar).name;
      return { events: events.map((e) => ({ ...e.info, calendar: name })) };
    },
  }),

  defineTool({
    name: 'calendar_find_free_time',
    title: 'Find free time',
    description:
      'Finds free slots of a given length within working hours, based on all (or selected) calendars. ' +
      'All-day events and events marked as "free" do not block time.',
    service: 'calendar',
    access: 'read',
    idempotent: true,
    inputSchema: {
      from: z.string().optional().describe('Start of the search period. Default now.'),
      to: z.string().optional().describe('End of the search period. Default 7 days later.'),
      duration_minutes: z.number().int().min(5).max(1440).describe('Required length in minutes.'),
      day_start: z.string().regex(/^\d{2}:\d{2}$/).optional().describe('Start of the working day, default 09:00.'),
      day_end: z.string().regex(/^\d{2}:\d{2}$/).optional().describe('End of the working day, default 17:00.'),
      weekdays_only: z.boolean().optional().describe('Only Monday to Friday. Default true.'),
      calendar: z.string().optional().describe('Only count this calendar. Default all.'),
      max: z.number().int().min(1).max(50).optional().describe('Maximum number of slots, default 10.'),
    },
    handler: async (ctx, args) => {
      const tz = ctx.config.timezone;
      const now = new Date();
      const { start, end } = range(ctx, args.from ?? formatInZone(now, tz), args.to);
      const busy = (await collect(ctx, start, end, args.calendar))
        .filter((o) => !o.info.all_day && !o.info.free && o.info.status !== 'CANCELLED')
        .map((o) => ({ start: o.start.getTime(), end: o.end.getTime() }))
        .sort((a, b) => a.start - b.start);
      const [startHour = 9, startMinute = 0] = (args.day_start ?? '09:00').split(':').map(Number);
      const [endHour = 17, endMinute = 0] = (args.day_end ?? '17:00').split(':').map(Number);
      const duration = args.duration_minutes * 60_000;
      const weekdaysOnly = args.weekdays_only ?? true;
      const max = args.max ?? 10;
      const slots: { from: string; to: string; minutes: number }[] = [];
      const slot = (from: number, to: number) => ({
        from: formatInZone(new Date(from), tz),
        to: formatInZone(new Date(to), tz),
        minutes: Math.round((to - from) / 60_000),
      });

      let dayCursor = wallTime(start, tz);
      for (let i = 0; i < 400 && slots.length < max; i++) {
        const dayStart = zonedToDate({ ...dayCursor, hour: startHour, minute: startMinute, second: 0 }, tz);
        const dayEnd = zonedToDate({ ...dayCursor, hour: endHour, minute: endMinute, second: 0 }, tz);
        if (dayStart >= end) break;
        const weekday = new Date(Date.UTC(dayCursor.year, dayCursor.month - 1, dayCursor.day)).getUTCDay();
        if (!weekdaysOnly || (weekday >= 1 && weekday <= 5)) {
          let cursor = Math.max(dayStart.getTime(), start.getTime());
          const limit = Math.min(dayEnd.getTime(), end.getTime());
          for (const block of busy) {
            if (block.end <= cursor || block.start >= limit) continue;
            if (block.start - cursor >= duration) {
              slots.push(slot(cursor, block.start));
              if (slots.length >= max) break;
            }
            cursor = Math.max(cursor, block.end);
          }
          if (slots.length < max && limit - cursor >= duration) slots.push(slot(cursor, limit));
        }
        const next = new Date(Date.UTC(dayCursor.year, dayCursor.month - 1, dayCursor.day + 1));
        dayCursor = { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate(), hour: 0, minute: 0, second: 0 };
      }
      return { free_slots: slots };
    },
  }),

  defineTool({
    name: 'calendar_create_event',
    title: 'Create event',
    description:
      'Creates an event in an iCloud calendar. Without "calendar" it goes into the first calendar from ' +
      'calendar_list_calendars. Inviting attendees is not possible with this extension.',
    service: 'calendar',
    access: 'write',
    inputSchema: {
      calendar: z.string().optional().describe('Name or id of the calendar.'),
      ...eventFields,
      title: z.string().min(1).max(500).describe('Title of the event.'),
      start: eventFields.start.unwrap(),
    },
    summarize: (args) => `Create event "${args.title}" on ${args.start}`,
    handler: async (ctx, args) => {
      const store = ctx.calendar();
      const calendar = args.calendar ? await store.findCalendar(args.calendar) : (await store.listCalendars())[0];
      if (!calendar) throw new ToolError('No calendar found.');
      const { uid, ics } = buildEvent(args, ctx.config.timezone);
      const id = await store.create(calendar, uid, ics);
      const [created] = occurrences(ics, id, ctx.config.timezone);
      return { created: true, calendar: CalendarStore.summary(calendar).name, event: created?.info };
    },
  }),

  defineTool({
    name: 'calendar_update_event',
    title: 'Update event',
    description:
      'Changes an event. Only the given fields change; for a recurring event the whole series. A new start ' +
      'without an end keeps the duration. Events with attendees cannot be changed.',
    service: 'calendar',
    access: 'write',
    inputSchema: { id: z.string().min(1).describe('Event id.'), ...eventFields },
    summarize: (args) => `Update event${args.title ? ` "${args.title}"` : ''}`,
    handler: async (ctx, args) => {
      const { id, ...changes } = args;
      const store = ctx.calendar();
      const { object } = await store.getObject(id);
      const data = object.data as string;
      if (hasAttendees(data)) {
        throw new ToolError('This event has attendees. Change it in the Calendar app so the attendees are notified correctly.');
      }
      const updated = updateEvent(data, changes, ctx.config.timezone);
      await store.update(object, updated);
      const [event] = occurrences(updated, object.url, ctx.config.timezone);
      return { updated: true, event: event?.info };
    },
  }),

  defineTool({
    name: 'calendar_delete_event',
    title: 'Delete event',
    description:
      'Deletes an event permanently. With occurrence_id only that one occurrence of a recurring event is removed; ' +
      'without it the whole series. If it is an invitation, iCloud may notify the organizer.',
    service: 'calendar',
    access: 'full',
    destructive: true,
    inputSchema: {
      id: z.string().min(1).describe('Event id.'),
      occurrence_id: z.string().optional().describe('Delete only this occurrence (from calendar_search_events).'),
    },
    summarize: (args) =>
      args.occurrence_id ? `Delete one occurrence (${args.occurrence_id}) of a recurring event` : 'Permanently delete the event',
    handler: async (ctx, args) => {
      const store = ctx.calendar();
      const { object } = await store.getObject(args.id);
      const [event] = occurrences(object.data as string, object.url, ctx.config.timezone);
      if (args.occurrence_id) {
        await store.update(object, excludeOccurrence(object.data as string, args.occurrence_id, ctx.config.timezone));
        return { deleted: 'one occurrence', title: event?.info.title, occurrence_id: args.occurrence_id };
      }
      await store.remove(object);
      return { deleted: event?.info.recurring ? 'whole series' : 'event', title: event?.info.title };
    },
  }),
];
