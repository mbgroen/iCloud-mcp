/**
 * Minimal vCard 3.0 reader and writer for iCloud contacts.
 *
 * A card is kept as a list of lines. Updates replace only the properties that
 * change and leave everything else (photo, social profiles, dates, Apple's
 * own X- properties) untouched, so editing from Claude never loses data that
 * the iPhone or Mac stored.
 */

import { randomUUID } from 'node:crypto';

export interface VLine {
  group?: string;
  /** Upper-case property name. */
  name: string;
  params: { name: string; value: string }[];
  value: string;
  /** Original text of a parsed line; written back unchanged. */
  raw?: string;
}

export interface Typed {
  waarde: string;
  type?: string;
}

export interface Address {
  type?: string;
  straat?: string;
  plaats?: string;
  provincie?: string;
  postcode?: string;
  land?: string;
}

export interface ContactInfo {
  id: string;
  uid: string;
  naam: string;
  voornaam?: string;
  achternaam?: string;
  bijnaam?: string;
  organisatie?: string;
  afdeling?: string;
  functie?: string;
  emails: Typed[];
  telefoons: Typed[];
  adressen: Address[];
  verjaardag?: string;
  notitie?: string;
  websites: string[];
}

export interface ContactInput {
  voornaam?: string;
  achternaam?: string;
  bijnaam?: string;
  organisatie?: string;
  afdeling?: string;
  functie?: string;
  emails?: Typed[];
  telefoons?: Typed[];
  adressen?: Address[];
  verjaardag?: string;
  notitie?: string;
  websites?: string[];
}

// ------------------------------------------------------------- parsing ---

export function unfold(text: string): string[] {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n[ \t]/g, '')
    .split('\n')
    .filter((line) => line.trim() !== '');
}

/** Splits on a separator that is not escaped with a backslash. */
function splitUnescaped(value: string, separator: string): string[] {
  const parts: string[] = [];
  let current = '';
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (char === '\\' && i + 1 < value.length) {
      current += char + value[i + 1];
      i++;
    } else if (char === separator) {
      parts.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts;
}

export function unescapeText(value: string): string {
  return value.replace(/\\([nN,;\\])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
}

export function escapeText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
}

export function parseLine(line: string): VLine | undefined {
  // The value starts after the first colon that is not inside a quoted param.
  let inQuotes = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') inQuotes = !inQuotes;
    else if (char === ':' && !inQuotes) {
      colon = i;
      break;
    }
  }
  if (colon < 0) return undefined;
  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const [nameWithGroup = '', ...rawParams] = head.split(';');
  const dot = nameWithGroup.indexOf('.');
  const group = dot >= 0 ? nameWithGroup.slice(0, dot) : undefined;
  const name = (dot >= 0 ? nameWithGroup.slice(dot + 1) : nameWithGroup).toUpperCase();
  const params = rawParams.map((raw) => {
    const eq = raw.indexOf('=');
    if (eq < 0) return { name: 'TYPE', value: raw };
    return { name: raw.slice(0, eq).toUpperCase(), value: raw.slice(eq + 1).replace(/^"|"$/g, '') };
  });
  return group ? { group, name, params, value, raw: line } : { name, params, value, raw: line };
}

export function parseCard(text: string): VLine[] {
  return unfold(text)
    .map(parseLine)
    .filter((line): line is VLine => line !== undefined);
}

// ------------------------------------------------------------- writing ---

function foldLine(line: string): string {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let current = '';
  let size = 0;
  for (const char of line) {
    const charSize = Buffer.byteLength(char, 'utf8');
    if (size + charSize > (out.length === 0 ? 75 : 74)) {
      out.push(current);
      current = '';
      size = 0;
    }
    current += char;
    size += charSize;
  }
  out.push(current);
  return out.join('\r\n ');
}

function formatParam(param: { name: string; value: string }): string {
  const value = /[;:,]/.test(param.value) ? `"${param.value}"` : param.value;
  return `${param.name}=${value}`;
}

export function serializeCard(lines: VLine[]): string {
  return (
    lines
      .map((line) => {
        if (line.raw !== undefined) return foldLine(line.raw);
        const head = [`${line.group ? `${line.group}.` : ''}${line.name}`, ...line.params.map(formatParam)].join(';');
        return foldLine(`${head}:${line.value}`);
      })
      .join('\r\n') + '\r\n'
  );
}

// ---------------------------------------------------------- interpreting ---

function first(lines: VLine[], name: string): VLine | undefined {
  return lines.find((line) => line.name === name);
}

function typesOf(line: VLine): string[] {
  return line.params
    .filter((p) => p.name === 'TYPE')
    .flatMap((p) => p.value.split(','))
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
}

const TYPE_LABELS: Record<string, string> = {
  home: 'thuis',
  work: 'werk',
  cell: 'mobiel',
  iphone: 'iphone',
  main: 'hoofdnummer',
  fax: 'fax',
  pager: 'pieper',
  other: 'overig',
};

const LABEL_TYPES: Record<string, string> = Object.fromEntries(
  Object.entries(TYPE_LABELS).map(([type, label]) => [label, type]),
);

/** The label Apple shows: a known TYPE or the item's X-ABLabel. */
function labelOf(line: VLine, lines: VLine[]): string | undefined {
  if (line.group) {
    const custom = lines.find((l) => l.group === line.group && l.name === 'X-ABLABEL');
    if (custom) return unescapeText(custom.value).replace(/^_\$!<(.*)>!\$_$/, '$1').toLowerCase();
  }
  const types = typesOf(line).filter((t) => !['internet', 'voice', 'pref', 'x400'].includes(t));
  const type = types[0];
  return type ? (TYPE_LABELS[type] ?? type) : undefined;
}

function isGroupCard(lines: VLine[]): boolean {
  const kind = first(lines, 'X-ADDRESSBOOKSERVER-KIND')?.value.toLowerCase();
  return kind === 'group';
}

export function isGroup(text: string): boolean {
  return isGroupCard(parseCard(text));
}

export function contactInfo(text: string, id: string): ContactInfo {
  const lines = parseCard(text);
  const n = first(lines, 'N');
  const [last = '', given = ''] = n ? splitUnescaped(n.value, ';').map(unescapeText) : [];
  const org = first(lines, 'ORG');
  const [organisation = '', department = ''] = org ? splitUnescaped(org.value, ';').map(unescapeText) : [];
  const fn = first(lines, 'FN');
  const info: ContactInfo = {
    id,
    uid: first(lines, 'UID')?.value ?? '',
    naam: (fn ? unescapeText(fn.value) : `${given} ${last}`.trim()) || organisation || '(geen naam)',
    emails: lines
      .filter((l) => l.name === 'EMAIL')
      .map((l) => ({ waarde: unescapeText(l.value), ...withType(labelOf(l, lines)) })),
    telefoons: lines
      .filter((l) => l.name === 'TEL')
      .map((l) => ({ waarde: unescapeText(l.value), ...withType(labelOf(l, lines)) })),
    adressen: lines
      .filter((l) => l.name === 'ADR')
      .map((l) => {
        const [, , street = '', city = '', region = '', postal = '', country = ''] = splitUnescaped(l.value, ';').map(unescapeText);
        const address: Address = {};
        const type = labelOf(l, lines);
        if (type) address.type = type;
        if (street) address.straat = street;
        if (city) address.plaats = city;
        if (region) address.provincie = region;
        if (postal) address.postcode = postal;
        if (country) address.land = country;
        return address;
      }),
    websites: lines.filter((l) => l.name === 'URL').map((l) => unescapeText(l.value)),
  };
  if (given) info.voornaam = given;
  if (last) info.achternaam = last;
  const nickname = first(lines, 'NICKNAME');
  if (nickname) info.bijnaam = unescapeText(nickname.value);
  if (organisation) info.organisatie = organisation;
  if (department) info.afdeling = department;
  const title = first(lines, 'TITLE');
  if (title) info.functie = unescapeText(title.value);
  const bday = first(lines, 'BDAY');
  if (bday) info.verjaardag = bday.value.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  const note = first(lines, 'NOTE');
  if (note) info.notitie = unescapeText(note.value);
  return info;
}

function withType(type: string | undefined): { type?: string } {
  return type ? { type } : {};
}

// ---------------------------------------------------------- building ---

function typeParams(label: string | undefined, kind: 'EMAIL' | 'TEL' | 'ADR'): VLine['params'] {
  const params: VLine['params'] = [];
  if (kind === 'EMAIL') params.push({ name: 'TYPE', value: 'INTERNET' });
  const type = label ? (LABEL_TYPES[label.toLowerCase()] ?? label.toLowerCase()) : undefined;
  if (type && /^[a-z0-9-]+$/.test(type)) params.push({ name: 'TYPE', value: type.toUpperCase() });
  if (kind === 'TEL' && (!type || ['home', 'work'].includes(type))) params.push({ name: 'TYPE', value: 'VOICE' });
  return params;
}

function displayName(input: ContactInput, fallback?: string): string {
  const name = [input.voornaam, input.achternaam].filter((p) => p && p.trim()).join(' ').trim();
  return name || input.organisatie?.trim() || fallback || '';
}

const MANAGED = ['N', 'FN', 'NICKNAME', 'ORG', 'TITLE', 'EMAIL', 'TEL', 'ADR', 'BDAY', 'NOTE', 'URL'];

/**
 * Applies changes to a card. A field left out stays as it is; an empty string
 * or empty list removes it.
 */
export function applyContact(lines: VLine[], input: ContactInput): VLine[] {
  let result = [...lines];
  const removeProps = (names: string[]) => {
    const groups = new Set(result.filter((l) => names.includes(l.name) && l.group).map((l) => l.group));
    result = result.filter(
      (l) => !names.includes(l.name) && !(l.group && groups.has(l.group) && ['X-ABLABEL', 'X-ABADR'].includes(l.name)),
    );
  };
  const end = () => {
    const index = result.findIndex((l) => l.name === 'END');
    return index < 0 ? result.length : index;
  };
  const add = (line: VLine) => result.splice(end(), 0, line);
  const current = contactInfo(serializeCard(lines), '');

  if (input.voornaam !== undefined || input.achternaam !== undefined) {
    const given = input.voornaam ?? current.voornaam ?? '';
    const family = input.achternaam ?? current.achternaam ?? '';
    removeProps(['N']);
    add({ name: 'N', params: [], value: `${escapeText(family)};${escapeText(given)};;;` });
  }
  if (input.organisatie !== undefined || input.afdeling !== undefined) {
    const organisation = input.organisatie ?? current.organisatie ?? '';
    const department = input.afdeling ?? current.afdeling ?? '';
    removeProps(['ORG']);
    if (organisation || department) add({ name: 'ORG', params: [], value: `${escapeText(organisation)};${escapeText(department)}` });
  }
  const single = (name: string, value: string | undefined, transform = escapeText) => {
    if (value === undefined) return;
    removeProps([name]);
    if (value.trim() !== '') add({ name, params: [], value: transform(value.trim()) });
  };
  single('NICKNAME', input.bijnaam);
  single('TITLE', input.functie);
  single('NOTE', input.notitie);
  single('BDAY', input.verjaardag, (v) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error('Verjaardag moet de vorm JJJJ-MM-DD hebben.');
    return v;
  });
  if (input.emails !== undefined) {
    removeProps(['EMAIL']);
    for (const email of input.emails) {
      if (!/^[^\s@]+@[^\s@]+$/.test(email.waarde.trim())) throw new Error(`Ongeldig e-mailadres "${email.waarde}".`);
      add({ name: 'EMAIL', params: typeParams(email.type, 'EMAIL'), value: escapeText(email.waarde.trim()) });
    }
  }
  if (input.telefoons !== undefined) {
    removeProps(['TEL']);
    for (const phone of input.telefoons) {
      add({ name: 'TEL', params: typeParams(phone.type, 'TEL'), value: escapeText(phone.waarde.trim()) });
    }
  }
  if (input.adressen !== undefined) {
    removeProps(['ADR']);
    for (const address of input.adressen) {
      const parts = ['', '', address.straat, address.plaats, address.provincie, address.postcode, address.land];
      add({ name: 'ADR', params: typeParams(address.type, 'ADR'), value: parts.map((p) => escapeText(p ?? '')).join(';') });
    }
  }
  if (input.websites !== undefined) {
    removeProps(['URL']);
    for (const url of input.websites) add({ name: 'URL', params: [], value: escapeText(url.trim()) });
  }

  // FN is required and follows the name unless the card had a custom one.
  const touchedName = input.voornaam !== undefined || input.achternaam !== undefined || input.organisatie !== undefined;
  if (touchedName || !first(result, 'FN')) {
    const merged = contactInfo(serializeCard(result), '');
    const fn = displayName(
      { voornaam: merged.voornaam, achternaam: merged.achternaam, organisatie: merged.organisatie },
      merged.emails[0]?.waarde,
    );
    if (!fn) throw new Error('Een contact heeft een naam, organisatie of e-mailadres nodig.');
    removeProps(['FN']);
    add({ name: 'FN', params: [], value: escapeText(fn) });
  }
  // Organisation-only cards show as companies in Apple Contacts.
  const merged = contactInfo(serializeCard(result), '');
  const hasPersonalName = Boolean(merged.voornaam || merged.achternaam);
  result = result.filter((l) => l.name !== 'X-ABSHOWAS');
  if (!hasPersonalName && merged.organisatie) add({ name: 'X-ABSHOWAS', params: [], value: 'COMPANY' });
  if (!first(result, 'N')) add({ name: 'N', params: [], value: ';;;;' });
  touchRev(result);
  return result;
}

function touchRev(lines: VLine[]): void {
  const rev = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const index = lines.findIndex((l) => l.name === 'REV');
  if (index >= 0) lines[index] = { name: 'REV', params: [], value: rev };
}

export function newCard(input: ContactInput): { uid: string; vcf: string } {
  const uid = randomUUID().toUpperCase();
  const base: VLine[] = [
    { name: 'BEGIN', params: [], value: 'VCARD' },
    { name: 'VERSION', params: [], value: '3.0' },
    { name: 'PRODID', params: [], value: '-//mbgroen//icloud-mcp//NL' },
    { name: 'UID', params: [], value: uid },
    { name: 'END', params: [], value: 'VCARD' },
  ];
  return { uid, vcf: serializeCard(applyContact(base, input)) };
}

export function isManagedProperty(name: string): boolean {
  return MANAGED.includes(name.toUpperCase());
}

// ---------------------------------------------------------- groups ---

export interface GroupInfo {
  id: string;
  uid: string;
  naam: string;
  leden: string[];
}

export function groupInfo(text: string, id: string): GroupInfo {
  const lines = parseCard(text);
  return {
    id,
    uid: first(lines, 'UID')?.value ?? '',
    naam: unescapeText(first(lines, 'FN')?.value ?? first(lines, 'N')?.value ?? '(geen naam)'),
    leden: lines
      .filter((l) => l.name === 'X-ADDRESSBOOKSERVER-MEMBER')
      .map((l) => l.value.replace(/^urn:uuid:/i, '')),
  };
}

export function newGroup(name: string): { uid: string; vcf: string } {
  const uid = randomUUID().toUpperCase();
  const lines: VLine[] = [
    { name: 'BEGIN', params: [], value: 'VCARD' },
    { name: 'VERSION', params: [], value: '3.0' },
    { name: 'PRODID', params: [], value: '-//mbgroen//icloud-mcp//NL' },
    { name: 'UID', params: [], value: uid },
    { name: 'N', params: [], value: escapeText(name) },
    { name: 'FN', params: [], value: escapeText(name) },
    { name: 'X-ADDRESSBOOKSERVER-KIND', params: [], value: 'group' },
    { name: 'END', params: [], value: 'VCARD' },
  ];
  return { uid, vcf: serializeCard(lines) };
}

export function updateGroup(
  text: string,
  changes: { naam?: string; toevoegen?: string[]; verwijderen?: string[] },
): string {
  let lines = parseCard(text);
  const end = () => {
    const index = lines.findIndex((l) => l.name === 'END');
    return index < 0 ? lines.length : index;
  };
  if (changes.naam !== undefined && changes.naam.trim() !== '') {
    lines = lines.filter((l) => l.name !== 'N' && l.name !== 'FN');
    lines.splice(end(), 0, { name: 'N', params: [], value: escapeText(changes.naam) }, { name: 'FN', params: [], value: escapeText(changes.naam) });
  }
  const remove = new Set((changes.verwijderen ?? []).map((uid) => uid.toUpperCase()));
  lines = lines.filter(
    (l) => !(l.name === 'X-ADDRESSBOOKSERVER-MEMBER' && remove.has(l.value.replace(/^urn:uuid:/i, '').toUpperCase())),
  );
  const present = new Set(
    lines.filter((l) => l.name === 'X-ADDRESSBOOKSERVER-MEMBER').map((l) => l.value.replace(/^urn:uuid:/i, '').toUpperCase()),
  );
  for (const uid of changes.toevoegen ?? []) {
    if (present.has(uid.toUpperCase())) continue;
    lines.splice(end(), 0, { name: 'X-ADDRESSBOOKSERVER-MEMBER', params: [], value: `urn:uuid:${uid}` });
    present.add(uid.toUpperCase());
  }
  touchRev(lines);
  return serializeCard(lines);
}
