/**
 * Calendar tools (CalDAV).
 *
 * Events are identified by the URL of their calendar object (`id`). One
 * occurrence of a recurring event is identified by `id` plus `herhaling_id`.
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

function range(ctx: Context, van?: string, tot?: string, defaultDays = 7) {
  const tz = ctx.config.timezone;
  const start = van ? parseInstant(van, tz) : (() => {
    const w = wallTime(new Date(), tz);
    return zonedToDate({ ...w, hour: 0, minute: 0, second: 0 }, tz);
  })();
  // A date alone as end means "up to and including that day".
  const end = tot
    ? /^\d{4}-\d{2}-\d{2}$/.test(tot.trim())
      ? new Date(parseInstant(tot, tz).getTime() + DAY)
      : parseInstant(tot, tz)
    : new Date(start.getTime() + defaultDays * DAY);
  if (end <= start) throw new ToolError('"tot" moet na "van" liggen.');
  if (end.getTime() - start.getTime() > 400 * DAY) throw new ToolError('Zoek in een periode van maximaal ongeveer een jaar.');
  return { start, end };
}

async function collect(ctx: Context, start: Date, end: Date, agenda?: string): Promise<Occurrence[]> {
  const store = ctx.calendar();
  const calendars = agenda ? [await store.findCalendar(agenda)] : await store.listCalendars();
  const all: Occurrence[] = [];
  await Promise.all(
    calendars.map(async (calendar) => {
      const objects = await store.objectsInRange(calendar, start, end);
      const name = CalendarStore.summary(calendar).naam;
      for (const object of objects) {
        if (typeof object.data !== 'string') continue;
        try {
          for (const occurrence of occurrences(object.data, object.url, ctx.config.timezone, { start, end })) {
            occurrence.info.kalender = name;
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
  titel: z.string().min(1).max(500).optional().describe('Titel van de afspraak.'),
  start: z
    .string()
    .optional()
    .describe('Begin. Lokale tijd zoals 2026-12-18T10:00, of alleen een datum (2026-12-18) voor een hele-dag-afspraak.'),
  eind: z
    .string()
    .optional()
    .describe('Einde, in dezelfde vorm. Bij hele dagen de laatste dag zelf. Standaard één uur na de start.'),
  hele_dag: z.boolean().optional().describe('True voor een hele-dag-afspraak.'),
  locatie: z.string().max(1000).optional().describe('Locatie. Lege tekst verwijdert hem.'),
  beschrijving: z.string().max(20_000).optional().describe('Notities. Lege tekst verwijdert ze.'),
  url: z.string().max(2000).optional().describe('Link bij de afspraak.'),
  herhaling: z
    .string()
    .optional()
    .describe('Herhaling als RRULE, bijvoorbeeld FREQ=WEEKLY;BYDAY=MO of FREQ=MONTHLY;COUNT=6. Leeg = niet herhalen.'),
  herinneringen_minuten: z
    .array(z.number().int().min(0).max(40_320))
    .max(5)
    .optional()
    .describe('Meldingen, in minuten vóór de start, bijvoorbeeld [15, 1440]. Lege lijst verwijdert ze.'),
};

export const agendaTools = [
  defineTool({
    name: 'agenda_lijst',
    title: 'Agenda\'s tonen',
    description: 'Toont de agenda\'s in iCloud met hun naam en id.',
    service: 'agenda',
    access: 'lezen',
    idempotent: true,
    inputSchema: {},
    handler: async (ctx) => {
      const calendars = await ctx.calendar().listCalendars();
      return { agendas: calendars.map((c) => CalendarStore.summary(c)) };
    },
  }),

  defineTool({
    name: 'afspraken_zoeken',
    title: 'Afspraken zoeken',
    description:
      'Zoekt afspraken in een periode, in alle agenda\'s of in één agenda. Terugkerende afspraken komen als losse ' +
      'keren terug, elk met een herhaling_id. Tijden staan in de ingestelde tijdzone.',
    service: 'agenda',
    access: 'lezen',
    idempotent: true,
    inputSchema: {
      van: z.string().optional().describe('Begin van de periode (datum of datum+tijd). Standaard vandaag.'),
      tot: z.string().optional().describe('Einde van de periode. Een datum telt tot en met die dag. Standaard 7 dagen na "van".'),
      agenda: z.string().optional().describe('Naam of id van één agenda. Standaard alle agenda\'s.'),
      tekst: z.string().optional().describe('Alleen afspraken met deze tekst in titel, locatie of notities.'),
      max: z.number().int().min(1).max(500).optional().describe('Maximaal aantal resultaten, standaard 100.'),
    },
    handler: async (ctx, args) => {
      const { start, end } = range(ctx, args.van, args.tot);
      let found = await collect(ctx, start, end, args.agenda);
      if (args.tekst) {
        const needle = args.tekst.toLowerCase();
        found = found.filter((o) =>
          [o.info.titel, o.info.locatie, o.info.beschrijving].some((v) => v?.toLowerCase().includes(needle)),
        );
      }
      const max = args.max ?? 100;
      return {
        periode: { van: formatInZone(start, ctx.config.timezone), tot: formatInZone(end, ctx.config.timezone) },
        totaal: found.length,
        afspraken: found.slice(0, max).map((o) => o.info),
        afgekapt: found.length > max,
      };
    },
  }),

  defineTool({
    name: 'afspraak_ophalen',
    title: 'Afspraak ophalen',
    description: 'Haalt één afspraak op met alle details. Bij een terugkerende afspraak krijg je de reeks zelf.',
    service: 'agenda',
    access: 'lezen',
    idempotent: true,
    inputSchema: { id: z.string().min(1).describe('Id van de afspraak, uit afspraken_zoeken.') },
    handler: async (ctx, args) => {
      const { calendar, object } = await ctx.calendar().getObject(args.id);
      const events = occurrences(object.data as string, object.url, ctx.config.timezone);
      const name = CalendarStore.summary(calendar).naam;
      return { afspraken: events.map((e) => ({ ...e.info, kalender: name })) };
    },
  }),

  defineTool({
    name: 'vrije_tijd_zoeken',
    title: 'Vrije tijd zoeken',
    description:
      'Zoekt vrije blokken van een bepaalde lengte binnen werktijden, op basis van alle (of gekozen) agenda\'s. ' +
      'Hele-dag-afspraken en afspraken gemarkeerd als "vrij" blokkeren geen tijd.',
    service: 'agenda',
    access: 'lezen',
    idempotent: true,
    inputSchema: {
      van: z.string().optional().describe('Begin van de zoekperiode. Standaard nu.'),
      tot: z.string().optional().describe('Einde van de zoekperiode. Standaard 7 dagen later.'),
      duur_minuten: z.number().int().min(5).max(1440).describe('Benodigde lengte in minuten.'),
      dag_start: z.string().regex(/^\d{2}:\d{2}$/).optional().describe('Begin van de werkdag, standaard 09:00.'),
      dag_eind: z.string().regex(/^\d{2}:\d{2}$/).optional().describe('Einde van de werkdag, standaard 17:00.'),
      alleen_werkdagen: z.boolean().optional().describe('Alleen maandag t/m vrijdag. Standaard true.'),
      agenda: z.string().optional().describe('Alleen deze agenda meetellen. Standaard alle.'),
      max: z.number().int().min(1).max(50).optional().describe('Maximaal aantal blokken, standaard 10.'),
    },
    handler: async (ctx, args) => {
      const tz = ctx.config.timezone;
      const now = new Date();
      const { start, end } = range(ctx, args.van ?? formatInZone(now, tz), args.tot);
      const busy = (await collect(ctx, start, end, args.agenda))
        .filter((o) => !o.info.hele_dag && !o.info.vrij && o.info.status !== 'CANCELLED')
        .map((o) => ({ start: o.start.getTime(), end: o.end.getTime() }))
        .sort((a, b) => a.start - b.start);
      const [startHour = 9, startMinute = 0] = (args.dag_start ?? '09:00').split(':').map(Number);
      const [endHour = 17, endMinute = 0] = (args.dag_eind ?? '17:00').split(':').map(Number);
      const duration = args.duur_minuten * 60_000;
      const weekdaysOnly = args.alleen_werkdagen ?? true;
      const max = args.max ?? 10;
      const slots: { van: string; tot: string; minuten: number }[] = [];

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
              slots.push({ van: formatInZone(new Date(cursor), tz), tot: formatInZone(new Date(block.start), tz), minuten: Math.round((block.start - cursor) / 60_000) });
              if (slots.length >= max) break;
            }
            cursor = Math.max(cursor, block.end);
          }
          if (slots.length < max && limit - cursor >= duration) {
            slots.push({ van: formatInZone(new Date(cursor), tz), tot: formatInZone(new Date(limit), tz), minuten: Math.round((limit - cursor) / 60_000) });
          }
        }
        const next = new Date(Date.UTC(dayCursor.year, dayCursor.month - 1, dayCursor.day + 1));
        dayCursor = { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate(), hour: 0, minute: 0, second: 0 };
      }
      return { vrije_blokken: slots };
    },
  }),

  defineTool({
    name: 'afspraak_aanmaken',
    title: 'Afspraak aanmaken',
    description:
      'Maakt een afspraak in een iCloud-agenda. Zonder "agenda" komt hij in de eerste agenda uit agenda_lijst. ' +
      'Genodigden uitnodigen kan niet via deze extensie.',
    service: 'agenda',
    access: 'schrijven',
    inputSchema: {
      agenda: z.string().optional().describe('Naam of id van de agenda.'),
      ...eventFields,
      titel: z.string().min(1).max(500).describe('Titel van de afspraak.'),
      start: eventFields.start.unwrap(),
    },
    summarize: (args) => `Afspraak "${args.titel}" aanmaken op ${args.start}`,
    handler: async (ctx, args) => {
      const store = ctx.calendar();
      const calendar = args.agenda ? await store.findCalendar(args.agenda) : (await store.listCalendars())[0];
      if (!calendar) throw new ToolError('Er is geen agenda gevonden.');
      const { uid, ics } = buildEvent(args, ctx.config.timezone);
      const id = await store.create(calendar, uid, ics);
      const [created] = occurrences(ics, id, ctx.config.timezone);
      return { aangemaakt: true, agenda: CalendarStore.summary(calendar).naam, afspraak: created?.info };
    },
  }),

  defineTool({
    name: 'afspraak_bijwerken',
    title: 'Afspraak bijwerken',
    description:
      'Wijzigt een afspraak. Alleen de opgegeven velden veranderen; bij een terugkerende afspraak de hele reeks. ' +
      'Een nieuwe start zonder eind behoudt de duur. Afspraken met genodigden kunnen niet worden gewijzigd.',
    service: 'agenda',
    access: 'schrijven',
    inputSchema: { id: z.string().min(1).describe('Id van de afspraak.'), ...eventFields },
    summarize: (args) => `Afspraak ${args.titel ? `"${args.titel}" ` : ''}bijwerken`,
    handler: async (ctx, args) => {
      const { id, ...changes } = args;
      const store = ctx.calendar();
      const { object } = await store.getObject(id);
      const data = object.data as string;
      if (hasAttendees(data)) {
        throw new ToolError('Deze afspraak heeft genodigden. Wijzig hem in de Agenda-app, zodat de genodigden correct worden ingelicht.');
      }
      const updated = updateEvent(data, changes, ctx.config.timezone);
      await store.update(object, updated);
      const [event] = occurrences(updated, object.url, ctx.config.timezone);
      return { bijgewerkt: true, afspraak: event?.info };
    },
  }),

  defineTool({
    name: 'afspraak_verwijderen',
    title: 'Afspraak verwijderen',
    description:
      'Verwijdert een afspraak definitief. Met herhaling_id verdwijnt alleen die ene keer van een terugkerende ' +
      'afspraak; zonder herhaling_id de hele reeks. Is het een uitnodiging, dan kan iCloud de organisator inlichten.',
    service: 'agenda',
    access: 'volledig',
    destructive: true,
    inputSchema: {
      id: z.string().min(1).describe('Id van de afspraak.'),
      herhaling_id: z.string().optional().describe('Alleen deze keer verwijderen (uit afspraken_zoeken).'),
    },
    summarize: (args) => (args.herhaling_id ? `Eén keer (${args.herhaling_id}) van een terugkerende afspraak verwijderen` : 'Afspraak definitief verwijderen'),
    handler: async (ctx, args) => {
      const store = ctx.calendar();
      const { object } = await store.getObject(args.id);
      const [event] = occurrences(object.data as string, object.url, ctx.config.timezone);
      if (args.herhaling_id) {
        await store.update(object, excludeOccurrence(object.data as string, args.herhaling_id, ctx.config.timezone));
        return { verwijderd: 'één keer', titel: event?.info.titel, herhaling_id: args.herhaling_id };
      }
      await store.remove(object);
      return { verwijderd: event?.info.terugkerend ? 'hele reeks' : 'afspraak', titel: event?.info.titel };
    },
  }),
];
