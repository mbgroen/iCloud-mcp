/**
 * CalDAV and CardDAV access to iCloud through tsdav.
 *
 * The client logs in lazily on first use, so starting the server and listing
 * its tools never touches the network. Each write uses the ETag it read
 * (If-Match), so a change made elsewhere in the meantime is not overwritten.
 */

import {
  createDAVClient,
  type DAVAddressBook,
  type DAVCalendar,
  type DAVCalendarObject,
  type DAVVCard,
} from 'tsdav';
import { randomUUID } from 'node:crypto';

type DavClient = Awaited<ReturnType<typeof createDAVClient>>;

export const CALDAV_URL = 'https://caldav.icloud.com';
export const CARDDAV_URL = 'https://contacts.icloud.com';

export class ICloudError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ICloudError';
  }
}

async function check(response: Response, what: string): Promise<void> {
  if (response.ok) return;
  if (response.status === 412) {
    throw new ICloudError(`${what} is intussen elders gewijzigd. Haal het opnieuw op en probeer het nog eens.`);
  }
  if (response.status === 401 || response.status === 403) {
    throw new ICloudError(`${what}: iCloud weigert de toegang (${response.status}). Controleer Apple ID en app-specifiek wachtwoord.`);
  }
  if (response.status === 404) throw new ICloudError(`${what}: niet gevonden.`);
  throw new ICloudError(`${what} mislukt: iCloud antwoordde ${response.status} ${response.statusText}.`);
}

function loginError(error: unknown, service: string): ICloudError {
  const message = error instanceof Error ? error.message : String(error);
  if (/401|unauthori[sz]ed|invalid credentials/i.test(message)) {
    return new ICloudError(
      `Inloggen bij iCloud ${service} mislukt: Apple ID of app-specifiek wachtwoord klopt niet.`,
    );
  }
  return new ICloudError(`Verbinden met iCloud ${service} mislukt: ${message}`);
}

class LazyDav {
  private client?: Promise<DavClient>;

  constructor(
    private readonly serverUrl: string,
    private readonly accountType: 'caldav' | 'carddav',
    private readonly username: string,
    private readonly password: string,
  ) {}

  get(): Promise<DavClient> {
    if (!this.client) {
      this.client = createDAVClient({
        serverUrl: this.serverUrl,
        credentials: { username: this.username, password: this.password },
        authMethod: 'Basic',
        defaultAccountType: this.accountType,
      }).catch((error: unknown) => {
        this.client = undefined;
        throw loginError(error, this.accountType === 'caldav' ? 'Agenda' : 'Contacten');
      });
    }
    return this.client;
  }
}

function filenameFor(uid: string, extension: string): string {
  const safe = uid.replace(/[^A-Za-z0-9-]/g, '');
  return `${safe || randomUUID().toUpperCase()}.${extension}`;
}

// ------------------------------------------------------------- calendar ---

export interface CalendarSummary {
  id: string;
  naam: string;
  kleur?: string;
  alleen_lezen?: boolean;
}

export class CalendarStore {
  private readonly dav: LazyDav;
  private calendars?: { at: number; list: DAVCalendar[] };

  constructor(username: string, password: string) {
    this.dav = new LazyDav(CALDAV_URL, 'caldav', username, password);
  }

  async listCalendars(): Promise<DAVCalendar[]> {
    if (this.calendars && Date.now() - this.calendars.at < 5 * 60_000) return this.calendars.list;
    const client = await this.dav.get();
    const all = await client.fetchCalendars();
    // Only calendars with events; old-style reminder lists (VTODO) are skipped.
    const list = all.filter((c) => !c.components || c.components.includes('VEVENT'));
    this.calendars = { at: Date.now(), list };
    return list;
  }

  static summary(calendar: DAVCalendar): CalendarSummary {
    const summary: CalendarSummary = {
      id: calendar.url,
      naam: typeof calendar.displayName === 'string' ? calendar.displayName : calendar.url,
    };
    const colour = (calendar as { calendarColor?: unknown }).calendarColor;
    if (typeof colour === 'string') summary.kleur = colour;
    return summary;
  }

  /** Finds a calendar by its id (URL) or its name, case-insensitive. */
  async findCalendar(idOrName: string): Promise<DAVCalendar> {
    const calendars = await this.listCalendars();
    const wanted = idOrName.trim().toLowerCase();
    const found =
      calendars.find((c) => c.url === idOrName.trim()) ??
      calendars.find((c) => String(c.displayName ?? '').toLowerCase() === wanted);
    if (!found) {
      const names = calendars.map((c) => String(c.displayName ?? c.url)).join(', ');
      throw new ICloudError(`Agenda "${idOrName}" bestaat niet. Beschikbaar: ${names}.`);
    }
    return found;
  }

  /** The calendar that holds an object URL. */
  async calendarOf(objectUrl: string): Promise<DAVCalendar> {
    const calendars = await this.listCalendars();
    const found = calendars
      .filter((c) => objectUrl.startsWith(c.url))
      .sort((a, b) => b.url.length - a.url.length)[0];
    if (!found) throw new ICloudError('Deze afspraak hoort niet bij een van je agenda\'s.');
    return found;
  }

  async objectsInRange(calendar: DAVCalendar, start: Date, end: Date): Promise<DAVCalendarObject[]> {
    const client = await this.dav.get();
    return client.fetchCalendarObjects({
      calendar,
      timeRange: { start: start.toISOString(), end: end.toISOString() },
    });
  }

  async getObject(url: string): Promise<{ calendar: DAVCalendar; object: DAVCalendarObject }> {
    const calendar = await this.calendarOf(url);
    const client = await this.dav.get();
    const [object] = await client.fetchCalendarObjects({ calendar, objectUrls: [url], useMultiGet: true });
    if (!object?.data) throw new ICloudError('Afspraak niet gevonden.');
    return { calendar, object };
  }

  async create(calendar: DAVCalendar, uid: string, ics: string): Promise<string> {
    const client = await this.dav.get();
    const filename = filenameFor(uid, 'ics');
    const response = await client.createCalendarObject({
      calendar,
      filename,
      iCalString: ics,
      headers: { 'If-None-Match': '*' },
    });
    await check(response, 'Afspraak aanmaken');
    return new URL(filename, calendar.url.endsWith('/') ? calendar.url : `${calendar.url}/`).toString();
  }

  async update(object: DAVCalendarObject, ics: string): Promise<void> {
    const client = await this.dav.get();
    const response = await client.updateCalendarObject({ calendarObject: { ...object, data: ics } });
    await check(response, 'Afspraak bijwerken');
  }

  async remove(object: DAVCalendarObject): Promise<void> {
    const client = await this.dav.get();
    const response = await client.deleteCalendarObject({ calendarObject: object });
    await check(response, 'Afspraak verwijderen');
  }

  async ping(): Promise<number> {
    this.calendars = undefined;
    return (await this.listCalendars()).length;
  }
}

// ------------------------------------------------------------- contacts ---

export class ContactStore {
  private readonly dav: LazyDav;
  private books?: DAVAddressBook[];
  private cards?: { at: number; book: string; list: DAVVCard[] };

  constructor(username: string, password: string) {
    this.dav = new LazyDav(CARDDAV_URL, 'carddav', username, password);
  }

  async addressBooks(): Promise<DAVAddressBook[]> {
    if (!this.books) {
      const client = await this.dav.get();
      this.books = await client.fetchAddressBooks();
      if (this.books.length === 0) throw new ICloudError('Geen adresboek gevonden in iCloud.');
    }
    return this.books;
  }

  async defaultBook(): Promise<DAVAddressBook> {
    const [book] = await this.addressBooks();
    if (!book) throw new ICloudError('Geen adresboek gevonden in iCloud.');
    return book;
  }

  /** All cards (contacts and groups), cached for one minute. */
  async allCards(): Promise<DAVVCard[]> {
    const book = await this.defaultBook();
    if (this.cards && this.cards.book === book.url && Date.now() - this.cards.at < 60_000) return this.cards.list;
    const client = await this.dav.get();
    const list = (await client.fetchVCards({ addressBook: book })).filter((card) => typeof card.data === 'string');
    this.cards = { at: Date.now(), book: book.url, list };
    return list;
  }

  async getCard(url: string): Promise<DAVVCard> {
    const book = await this.defaultBook();
    const client = await this.dav.get();
    const [card] = await client.fetchVCards({ addressBook: book, objectUrls: [url], useMultiGet: true });
    if (!card?.data) throw new ICloudError('Contact niet gevonden.');
    return card;
  }

  async create(uid: string, vcf: string): Promise<string> {
    const book = await this.defaultBook();
    const client = await this.dav.get();
    const filename = filenameFor(uid, 'vcf');
    const response = await client.createVCard({
      addressBook: book,
      filename,
      vCardString: vcf,
      headers: { 'If-None-Match': '*' },
    });
    await check(response, 'Contact aanmaken');
    this.cards = undefined;
    return new URL(filename, book.url.endsWith('/') ? book.url : `${book.url}/`).toString();
  }

  async update(card: DAVVCard, vcf: string): Promise<void> {
    const client = await this.dav.get();
    const response = await client.updateVCard({ vCard: { ...card, data: vcf } });
    await check(response, 'Contact bijwerken');
    this.cards = undefined;
  }

  async remove(card: DAVVCard): Promise<void> {
    const client = await this.dav.get();
    const response = await client.deleteVCard({ vCard: card });
    await check(response, 'Contact verwijderen');
    this.cards = undefined;
  }

  async ping(): Promise<number> {
    this.cards = undefined;
    return (await this.allCards()).length;
  }
}
