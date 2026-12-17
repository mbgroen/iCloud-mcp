/**
 * iCloud Mail over IMAP (imap.mail.me.com:993) and SMTP (smtp.mail.me.com:587).
 *
 * One IMAP connection is opened on first use and closed after two minutes
 * without activity. Every message action names messages by folder and UID, so
 * an action can never hit a different message than the one that was read.
 * Nothing here expunges a whole mailbox: permanent deletion uses UID EXPUNGE
 * for exactly the given messages, and is refused when the server lacks it.
 */

import { ImapFlow, type FetchMessageObject, type MessageStructureObject } from 'imapflow';
import nodemailer from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer';
import { simpleParser, type ParsedMail, type AddressObject } from 'mailparser';

export const IMAP_HOST = 'imap.mail.me.com';
export const SMTP_HOST = 'smtp.mail.me.com';

/** iCloud refuses messages over 20 MB, including encoding overhead. */
export const MAX_MESSAGE_BYTES = 20 * 1024 * 1024;

export class MailError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MailError';
  }
}

export type SpecialFolder = 'sent' | 'drafts' | 'trash' | 'junk' | 'archive';

const SPECIAL_USE: Record<SpecialFolder, string> = {
  sent: '\\Sent',
  drafts: '\\Drafts',
  trash: '\\Trash',
  junk: '\\Junk',
  archive: '\\Archive',
};

/** Names iCloud uses when it does not announce SPECIAL-USE. */
const SPECIAL_NAMES: Record<SpecialFolder, string[]> = {
  sent: ['Sent Messages', 'Sent'],
  drafts: ['Drafts'],
  trash: ['Deleted Messages', 'Trash'],
  junk: ['Junk'],
  archive: ['Archive'],
};

export interface FolderInfo {
  map: string;
  naam: string;
  speciaal?: SpecialFolder | 'inbox';
  berichten?: number;
  ongelezen?: number;
}

export interface MessageSummary {
  uid: number;
  map: string;
  datum?: string;
  van?: string;
  aan?: string;
  onderwerp?: string;
  gelezen: boolean;
  gemarkeerd: boolean;
  beantwoord: boolean;
  bijlagen: boolean;
  grootte?: number;
}

export interface AttachmentInfo {
  index: number;
  naam: string;
  type: string;
  grootte: number;
}

export interface MessageDetail {
  uid: number;
  map: string;
  datum?: string;
  van?: string;
  aan?: string;
  cc?: string;
  antwoord_aan?: string;
  onderwerp?: string;
  message_id?: string;
  tekst: string;
  tekst_afgekapt: boolean;
  bijlagen: AttachmentInfo[];
  gelezen: boolean;
  gemarkeerd: boolean;
}

export interface SearchCriteria {
  van?: string;
  aan?: string;
  onderwerp?: string;
  tekst?: string;
  sinds?: Date;
  voor?: Date;
  ongelezen?: boolean;
  gemarkeerd?: boolean;
}

export interface OutgoingAttachment {
  filename: string;
  content: Buffer;
  contentType?: string;
}

export interface Outgoing {
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  text: string;
  html?: string;
  attachments?: OutgoingAttachment[];
  inReplyTo?: string;
  references?: string[];
}

function addresses(value: AddressObject | AddressObject[] | undefined): string | undefined {
  if (!value) return undefined;
  const list = Array.isArray(value) ? value : [value];
  const text = list.map((a) => a.text).filter(Boolean).join(', ');
  return text || undefined;
}

function envelopeAddresses(list: { name?: string; address?: string }[] | undefined): string | undefined {
  if (!list || list.length === 0) return undefined;
  return list
    .map((a) => (a.name ? `${a.name} <${a.address ?? ''}>` : (a.address ?? '')))
    .filter(Boolean)
    .join(', ');
}

function hasAttachment(node: MessageStructureObject | undefined): boolean {
  if (!node) return false;
  if (node.disposition?.toLowerCase() === 'attachment') return true;
  return (node.childNodes ?? []).some(hasAttachment);
}

/** Only real attachments, not inline images that belong to the HTML body. */
function attachmentsOf(parsed: ParsedMail) {
  return parsed.attachments.filter((a) => !(a.related && a.contentDisposition === 'inline'));
}

export function safeFilename(name: string | undefined, fallback = 'bijlage'): string {
  const base = (name ?? '').split(/[\\/]/).pop() ?? '';
  const cleaned = [...base]
    .map((char) => (char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f || ':*?"<>|'.includes(char) ? '_' : char))
    .join('')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 180);
  return cleaned || fallback;
}

export class MailStore {
  private client?: ImapFlow;
  private connecting?: Promise<ImapFlow>;
  private idleTimer?: NodeJS.Timeout;
  private folders?: { at: number; list: Awaited<ReturnType<ImapFlow['list']>> };

  constructor(
    private readonly address: string,
    private readonly password: string,
  ) {}

  private async connect(): Promise<ImapFlow> {
    if (this.client?.usable) return this.client;
    if (this.connecting) return this.connecting;
    const client = new ImapFlow({
      host: IMAP_HOST,
      port: 993,
      secure: true,
      auth: { user: this.address, pass: this.password },
      logger: false,
      tls: { minVersion: 'TLSv1.2' },
      connectionTimeout: 30_000,
      greetingTimeout: 30_000,
      socketTimeout: 120_000,
    });
    client.on('error', () => {
      // Connection-level errors surface through the pending command; a broken
      // connection is replaced on the next use.
    });
    this.connecting = client
      .connect()
      .then(() => {
        this.client = client;
        return client;
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        const auth = (error as { authenticationFailed?: boolean }).authenticationFailed || /auth/i.test(message);
        throw new MailError(
          auth
            ? 'Inloggen bij iCloud Mail mislukt: mailadres of app-specifiek wachtwoord klopt niet.'
            : `Verbinden met iCloud Mail mislukt: ${message}`,
        );
      })
      .finally(() => {
        this.connecting = undefined;
      });
    return this.connecting;
  }

  /** Runs `fn` with a connection, and schedules the idle disconnect. */
  private async use<T>(fn: (client: ImapFlow) => Promise<T>): Promise<T> {
    const client = await this.connect();
    clearTimeout(this.idleTimer);
    try {
      return await fn(client);
    } finally {
      this.idleTimer = setTimeout(() => void this.close(), 120_000);
      this.idleTimer.unref();
    }
  }

  /** Runs `fn` with a folder selected and locked. */
  private async inFolder<T>(folder: string, fn: (client: ImapFlow) => Promise<T>): Promise<T> {
    return this.use(async (client) => {
      let lock;
      try {
        lock = await client.getMailboxLock(folder);
      } catch {
        throw new MailError(`Map "${folder}" bestaat niet. Gebruik mail_mappen voor de juiste naam.`);
      }
      try {
        return await fn(client);
      } finally {
        lock.release();
      }
    });
  }

  async close(): Promise<void> {
    const client = this.client;
    this.client = undefined;
    if (client) await client.logout().catch(() => undefined);
  }

  private async rawFolders() {
    if (this.folders && Date.now() - this.folders.at < 60_000) return this.folders.list;
    const list = await this.use((client) => client.list());
    this.folders = { at: Date.now(), list };
    return list;
  }

  async specialFolder(kind: SpecialFolder): Promise<string> {
    const folders = await this.rawFolders();
    const byFlag = folders.find((f) => f.specialUse === SPECIAL_USE[kind]);
    if (byFlag) return byFlag.path;
    for (const name of SPECIAL_NAMES[kind]) {
      const byName = folders.find((f) => f.path.toLowerCase() === name.toLowerCase());
      if (byName) return byName.path;
    }
    throw new MailError(`Kon de map voor ${kind} niet vinden.`);
  }

  private async specialOf(path: string): Promise<FolderInfo['speciaal']> {
    if (path.toUpperCase() === 'INBOX') return 'inbox';
    for (const kind of Object.keys(SPECIAL_USE) as SpecialFolder[]) {
      try {
        if ((await this.specialFolder(kind)) === path) return kind;
      } catch {
        // Folder kind not present.
      }
    }
    return undefined;
  }

  async listFolders(withCounts: boolean): Promise<FolderInfo[]> {
    const folders = withCounts
      ? await this.use((client) => client.list({ statusQuery: { messages: true, unseen: true } }))
      : await this.rawFolders();
    const result: FolderInfo[] = [];
    for (const folder of folders) {
      if (folder.flags?.has('\\Noselect')) continue;
      const info: FolderInfo = { map: folder.path, naam: folder.name };
      const special = await this.specialOf(folder.path);
      if (special) info.speciaal = special;
      if (folder.status?.messages !== undefined) info.berichten = folder.status.messages;
      if (folder.status?.unseen !== undefined) info.ongelezen = folder.status.unseen;
      result.push(info);
    }
    return result;
  }

  async search(folder: string, criteria: SearchCriteria, limit: number, offset: number) {
    return this.inFolder(folder, async (client) => {
      const query: Record<string, unknown> = {};
      if (criteria.van) query.from = criteria.van;
      if (criteria.aan) query.to = criteria.aan;
      if (criteria.onderwerp) query.subject = criteria.onderwerp;
      if (criteria.tekst) query.text = criteria.tekst;
      if (criteria.sinds) query.since = criteria.sinds;
      if (criteria.voor) query.before = criteria.voor;
      if (criteria.ongelezen !== undefined) query.seen = !criteria.ongelezen;
      if (criteria.gemarkeerd !== undefined) query.flagged = criteria.gemarkeerd;
      if (Object.keys(query).length === 0) query.all = true;
      const found = await client.search(query, { uid: true });
      const uids = (found || []).sort((a, b) => b - a);
      const page = uids.slice(offset, offset + limit);
      const messages: MessageSummary[] = [];
      if (page.length > 0) {
        const fetched = await client.fetchAll(
          page.join(','),
          { uid: true, envelope: true, flags: true, size: true, bodyStructure: true, internalDate: true },
          { uid: true },
        );
        const byUid = new Map(fetched.map((m) => [m.uid, m]));
        for (const uid of page) {
          const message = byUid.get(uid);
          if (message) messages.push(this.summary(folder, message));
        }
      }
      return { totaal: uids.length, berichten: messages };
    });
  }

  private summary(folder: string, message: FetchMessageObject): MessageSummary {
    const flags = message.flags ?? new Set<string>();
    const date = message.envelope?.date ?? message.internalDate;
    const summary: MessageSummary = {
      uid: message.uid,
      map: folder,
      gelezen: flags.has('\\Seen'),
      gemarkeerd: flags.has('\\Flagged'),
      beantwoord: flags.has('\\Answered'),
      bijlagen: hasAttachment(message.bodyStructure),
    };
    if (date) summary.datum = new Date(date).toISOString();
    const from = envelopeAddresses(message.envelope?.from);
    if (from) summary.van = from;
    const to = envelopeAddresses(message.envelope?.to);
    if (to) summary.aan = to;
    if (message.envelope?.subject) summary.onderwerp = message.envelope.subject;
    if (message.size !== undefined) summary.grootte = message.size;
    return summary;
  }

  /** Fetches and parses one message without marking it as read. */
  async fetchParsed(folder: string, uid: number): Promise<{ parsed: ParsedMail; flags: Set<string> }> {
    return this.inFolder(folder, async (client) => {
      const message = await client.fetchOne(String(uid), { source: true, flags: true, uid: true }, { uid: true });
      if (!message || !message.source) throw new MailError(`Bericht ${uid} niet gevonden in "${folder}".`);
      return { parsed: await simpleParser(message.source), flags: message.flags ?? new Set<string>() };
    });
  }

  async getMessage(folder: string, uid: number, maxChars: number): Promise<MessageDetail> {
    const { parsed, flags } = await this.fetchParsed(folder, uid);
    const text = (parsed.text ?? '').trim();
    const detail: MessageDetail = {
      uid,
      map: folder,
      tekst: text.slice(0, maxChars),
      tekst_afgekapt: text.length > maxChars,
      bijlagen: attachmentsOf(parsed).map((a, index) => ({
        index,
        naam: safeFilename(a.filename, `bijlage-${index + 1}`),
        type: a.contentType,
        grootte: a.size,
      })),
      gelezen: flags.has('\\Seen'),
      gemarkeerd: flags.has('\\Flagged'),
    };
    if (parsed.date) detail.datum = parsed.date.toISOString();
    const from = addresses(parsed.from);
    if (from) detail.van = from;
    const to = addresses(parsed.to);
    if (to) detail.aan = to;
    const cc = addresses(parsed.cc);
    if (cc) detail.cc = cc;
    const replyTo = addresses(parsed.replyTo);
    if (replyTo) detail.antwoord_aan = replyTo;
    if (parsed.subject) detail.onderwerp = parsed.subject;
    if (parsed.messageId) detail.message_id = parsed.messageId;
    return detail;
  }

  async getAttachment(folder: string, uid: number, index: number): Promise<OutgoingAttachment & { size: number }> {
    const { parsed } = await this.fetchParsed(folder, uid);
    const attachment = attachmentsOf(parsed)[index];
    if (!attachment) throw new MailError(`Bericht ${uid} heeft geen bijlage met index ${index}.`);
    return {
      filename: safeFilename(attachment.filename, `bijlage-${index + 1}`),
      content: attachment.content,
      contentType: attachment.contentType,
      size: attachment.size,
    };
  }

  async setFlags(folder: string, uids: number[], changes: { gelezen?: boolean; gemarkeerd?: boolean }) {
    return this.inFolder(folder, async (client) => {
      const range = uids.join(',');
      const apply = async (flag: string, on: boolean | undefined) => {
        if (on === undefined) return;
        if (on) await client.messageFlagsAdd(range, [flag], { uid: true });
        else await client.messageFlagsRemove(range, [flag], { uid: true });
      };
      await apply('\\Seen', changes.gelezen);
      await apply('\\Flagged', changes.gemarkeerd);
      return { bijgewerkt: uids.length };
    });
  }

  async addFlag(folder: string, uid: number, flag: string): Promise<void> {
    await this.inFolder(folder, async (client) => {
      await client.messageFlagsAdd(String(uid), [flag], { uid: true });
    });
  }

  async move(folder: string, uids: number[], destination: string) {
    const folders = await this.rawFolders();
    if (!folders.some((f) => f.path === destination)) {
      throw new MailError(`Doelmap "${destination}" bestaat niet. Gebruik mail_mappen voor de juiste naam.`);
    }
    if (destination === folder) throw new MailError('Bron- en doelmap zijn gelijk.');
    return this.inFolder(folder, async (client) => {
      const result = await client.messageMove(uids.join(','), destination, { uid: true });
      if (!result) throw new MailError('Verplaatsen mislukt.');
      const map = result.uidMap ? Object.fromEntries(result.uidMap) : undefined;
      return { verplaatst: uids.length, naar: destination, nieuwe_uids: map };
    });
  }

  async trash(folder: string, uids: number[]) {
    const trash = await this.specialFolder('trash');
    if (folder === trash) throw new MailError('Deze berichten staan al in de prullenbak.');
    return this.move(folder, uids, trash);
  }

  async deletePermanently(folder: string, uids: number[]) {
    return this.inFolder(folder, async (client) => {
      if (!client.capabilities.has('UIDPLUS')) {
        throw new MailError('De mailserver ondersteunt geen gericht verwijderen (UIDPLUS); er is niets verwijderd.');
      }
      const ok = await client.messageDelete(uids.join(','), { uid: true });
      if (!ok) throw new MailError('Definitief verwijderen mislukt.');
      return { verwijderd: uids.length };
    });
  }

  async createFolder(path: string) {
    const result = await this.use((client) => client.mailboxCreate(path));
    this.folders = undefined;
    return { map: result.path, aangemaakt: result.created };
  }

  private async assertNotSpecial(path: string): Promise<void> {
    if ((await this.specialOf(path)) !== undefined) {
      throw new MailError(`"${path}" is een systeemmap en kan niet worden hernoemd of verwijderd.`);
    }
  }

  async renameFolder(path: string, newPath: string) {
    await this.assertNotSpecial(path);
    const result = await this.use((client) => client.mailboxRename(path, newPath));
    this.folders = undefined;
    return { oud: result.path, nieuw: result.newPath };
  }

  async deleteFolder(path: string) {
    await this.assertNotSpecial(path);
    await this.use((client) => client.mailboxDelete(path));
    this.folders = undefined;
    return { verwijderd: path };
  }

  /** Composes a raw RFC 5322 message. */
  async compose(message: Outgoing, from: string, keepBcc: boolean): Promise<{ raw: Buffer; messageId: string }> {
    const composer = new MailComposer({
      from,
      to: message.to,
      cc: message.cc,
      bcc: message.bcc,
      subject: message.subject,
      text: message.text,
      html: message.html,
      attachments: message.attachments?.map((a) => ({
        filename: a.filename,
        content: a.content,
        contentType: a.contentType,
      })),
      inReplyTo: message.inReplyTo,
      references: message.references,
    });
    const mime = composer.compile();
    mime.keepBcc = keepBcc;
    const raw = await mime.build();
    if (raw.length > MAX_MESSAGE_BYTES) {
      throw new MailError(
        `Het bericht is ${(raw.length / 1024 / 1024).toFixed(1)} MB; iCloud accepteert maximaal 20 MB. Gebruik minder of kleinere bijlagen.`,
      );
    }
    const messageId = mime.messageId();
    return { raw, messageId };
  }

  async appendDraft(message: Outgoing, from: string) {
    const { raw, messageId } = await this.compose(message, from, true);
    const drafts = await this.specialFolder('drafts');
    const result = await this.use((client) => client.append(drafts, raw, ['\\Draft', '\\Seen']));
    if (!result) throw new MailError('Concept opslaan mislukt.');
    return { map: drafts, uid: result.uid, message_id: messageId };
  }

  /**
   * Sends through iCloud SMTP, then makes sure a copy is in Sent: iCloud
   * usually files it there itself; if not, the copy is appended.
   */
  async send(message: Outgoing, from: string) {
    const { raw, messageId } = await this.compose(message, from, false);
    const recipients = [...message.to, ...(message.cc ?? []), ...(message.bcc ?? [])];
    const transport = nodemailer.createTransport({
      host: SMTP_HOST,
      port: 587,
      secure: false,
      requireTLS: true,
      auth: { user: this.address, pass: this.password },
      tls: { minVersion: 'TLSv1.2' },
      connectionTimeout: 30_000,
      socketTimeout: 120_000,
      logger: false,
    });
    try {
      const info = await transport.sendMail({ envelope: { from, to: recipients }, raw });
      const rejected = (info.rejected ?? []).map(String);
      let sentCopy = 'onbekend';
      try {
        sentCopy = await this.ensureSentCopy(raw, messageId);
      } catch {
        sentCopy = 'niet gelukt';
      }
      return {
        verzonden: true,
        message_id: messageId,
        ontvangers: recipients.length - rejected.length,
        geweigerd: rejected,
        kopie_in_verzonden: sentCopy,
      };
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      if (/auth/i.test(text)) {
        throw new MailError('Verzenden mislukt: iCloud weigert de inlog. Controleer mailadres en app-specifiek wachtwoord.');
      }
      throw new MailError(`Verzenden mislukt: ${text}`);
    } finally {
      transport.close();
    }
  }

  private async ensureSentCopy(raw: Buffer, messageId: string): Promise<string> {
    const sent = await this.specialFolder('sent');
    for (const wait of [1500, 2500]) {
      await new Promise((resolve) => setTimeout(resolve, wait));
      const found = await this.inFolder(sent, async (client) =>
        client.search({ header: { 'message-id': messageId } }, { uid: true }),
      );
      if (found && found.length > 0) return 'door iCloud';
    }
    await this.use((client) => client.append(sent, raw, ['\\Seen']));
    return 'toegevoegd';
  }

  async ping(): Promise<number> {
    return (await this.listFolders(false)).length;
  }
}
