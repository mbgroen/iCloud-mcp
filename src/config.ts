/**
 * Configuration for the iCloud MCP server.
 *
 * All settings come from environment variables. The MCPB manifest maps the
 * extension's settings onto these variables; Claude Code passes them with
 * `claude mcp add -e ...`. The server has no notion of where they came from.
 *
 * The access model follows the other mbgroen bundles (e-Boekhouden, UniFi):
 * one switch per service, plus global levels for writing and for irreversible
 * actions. Sending mail is a separate switch with its own recipient allowlist.
 */

import { homedir } from 'node:os';
import { isAbsolute, resolve } from 'node:path';

/**
 * Access levels, from least to most privileged.
 *
 * - `lezen`     — only reading.
 * - `schrijven` — plus creating and changing, including moving mail to the
 *                 trash (which can be undone).
 * - `volledig`  — plus irreversible actions: deleting events, contacts,
 *                 groups and mail folders, and deleting mail permanently.
 */
export const ACCESS_LEVELS = ['lezen', 'schrijven', 'volledig'] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

export const ACCESS_RANK: Record<AccessLevel, number> = {
  lezen: 0,
  schrijven: 1,
  volledig: 2,
};

export const ACCESS_LEVEL_LABELS: Record<AccessLevel, string> = {
  lezen: 'Alleen lezen',
  schrijven: 'Lezen en schrijven (aanmaken, wijzigen, naar prullenbak)',
  volledig: 'Volledig (inclusief definitief verwijderen)',
};

export const SERVICES = ['agenda', 'contacten', 'mail'] as const;
export type Service = (typeof SERVICES)[number];

export const SERVICE_LABELS: Record<Service, string> = {
  agenda: 'Agenda',
  contacten: 'Contacten',
  mail: 'Mail',
};

/** Recipient allowlist for sending. Exact addresses and whole domains. */
export interface RecipientPolicy {
  /** `*` was configured: every syntactically valid address is allowed. */
  allowAll: boolean;
  /** Lower-cased exact addresses. */
  addresses: string[];
  /** Lower-cased domains, configured as `@example.com`. */
  domains: string[];
}

export interface Config {
  appleId: string;
  /** App-specific password. Never log, print or return this value. */
  password: string;
  /** Where the password came from, for diagnostics only. */
  passwordSource: 'instelling' | 'keychain' | 'geen';
  mailAddress: string;
  timezone: string;
  services: Record<Service, boolean>;
  accessLevel: AccessLevel;
  /** Sending is allowed: Mail is on, the switch is on and recipients are set. */
  mailSend: boolean;
  recipients: RecipientPolicy;
  /** Folder where downloaded attachments are saved. */
  downloadDir: string;
  /** Attachments to send must come from inside this folder. */
  attachmentSourceDir: string;
  /** Problems with the settings that did not stop the server. Dutch. */
  warnings: string[];
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export const ENV = {
  appleId: 'ICLOUD_APPLE_ID',
  password: 'ICLOUD_APP_PASSWORD',
  mailAddress: 'ICLOUD_MAIL_ADDRESS',
  timezone: 'ICLOUD_TIMEZONE',
  enableCalendar: 'ICLOUD_ENABLE_CALENDAR',
  enableContacts: 'ICLOUD_ENABLE_CONTACTS',
  enableMail: 'ICLOUD_ENABLE_MAIL',
  allowWrite: 'ICLOUD_ALLOW_WRITE',
  allowDestructive: 'ICLOUD_ALLOW_DESTRUCTIVE',
  allowMailSend: 'ICLOUD_ALLOW_MAIL_SEND',
  recipients: 'ICLOUD_MAIL_ALLOWED_RECIPIENTS',
  downloadDir: 'ICLOUD_DOWNLOAD_DIR',
  attachmentSourceDir: 'ICLOUD_ATTACHMENT_SOURCE_DIR',
} as const;

export const DEFAULT_TIMEZONE = 'Europe/Amsterdam';

/**
 * Reads an environment value. Claude Desktop leaves `${user_config.x}` in
 * place when a setting has no value; that counts as unset.
 */
function readString(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name]?.trim();
  if (!value || /^\$\{[^}]*\}$/.test(value)) return undefined;
  return value;
}

/**
 * Reads a boolean. Only recognised values count; anything else falls back to
 * the default, so a typo can never grant more than the default does.
 */
export function readBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  const normalised = value.trim().toLowerCase();
  if (['true', '1', 'yes', 'ja', 'on', 'aan'].includes(normalised)) return true;
  if (['false', '0', 'no', 'nee', 'off', 'uit'].includes(normalised)) return false;
  return fallback;
}

const ADDRESS = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
const DOMAIN = /^@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

export function isValidAddress(value: string): boolean {
  return ADDRESS.test(value.trim());
}

/** Parses the comma-separated allowlist. Invalid entries are reported, not fatal. */
export function parseRecipients(value: string | undefined): { policy: RecipientPolicy; invalid: string[] } {
  const policy: RecipientPolicy = { allowAll: false, addresses: [], domains: [] };
  const invalid: string[] = [];
  if (!value) return { policy, invalid };
  for (const raw of value.split(/[,;\n]/)) {
    const entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (entry === '*') policy.allowAll = true;
    else if (DOMAIN.test(entry)) policy.domains.push(entry.slice(1));
    else if (ADDRESS.test(entry)) policy.addresses.push(entry);
    else invalid.push(raw.trim());
  }
  policy.addresses = [...new Set(policy.addresses)];
  policy.domains = [...new Set(policy.domains)];
  return { policy, invalid };
}

export function policyIsEmpty(policy: RecipientPolicy): boolean {
  return !policy.allowAll && policy.addresses.length === 0 && policy.domains.length === 0;
}

/** True when the address may receive mail under this policy. */
export function recipientAllowed(policy: RecipientPolicy, address: string): boolean {
  const normalised = address.trim().toLowerCase();
  if (!ADDRESS.test(normalised)) return false;
  if (policy.allowAll) return true;
  if (policy.addresses.includes(normalised)) return true;
  const domain = normalised.slice(normalised.lastIndexOf('@') + 1);
  return policy.domains.includes(domain);
}

/**
 * Derives the effective access level from the two toggles. As in the
 * e-Boekhouden bundle, "Onomkeerbare acties" only has meaning with writing
 * enabled; on its own it leaves the server read-only.
 */
export function resolveAccessLevel(allowWrite: boolean, allowDestructive: boolean): AccessLevel {
  if (!allowWrite) return 'lezen';
  return allowDestructive ? 'volledig' : 'schrijven';
}

function validTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function expandHome(path: string): string {
  if (path === '~') return homedir();
  if (path.startsWith('~/')) return resolve(homedir(), path.slice(2));
  return path;
}

function readDirectory(env: NodeJS.ProcessEnv, name: string, fallback: string, warnings: string[]): string {
  const raw = readString(env, name);
  if (!raw) return fallback;
  const expanded = expandHome(raw);
  if (!isAbsolute(expanded)) {
    warnings.push(`${name} moet een absoluut pad zijn; de standaardmap wordt gebruikt.`);
    return fallback;
  }
  return resolve(expanded);
}

/** Looks the password up when no setting provides it (macOS Keychain). */
export type PasswordLookup = (appleId: string) => string | undefined;

/**
 * Loads and validates the configuration. Pure apart from `lookupPassword`, so
 * the mapping from switches to rights is fully unit-testable.
 */
export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  lookupPassword: PasswordLookup = () => undefined,
): Config {
  const warnings: string[] = [];

  const services: Record<Service, boolean> = {
    agenda: readBoolean(readString(env, ENV.enableCalendar), true),
    contacten: readBoolean(readString(env, ENV.enableContacts), false),
    mail: readBoolean(readString(env, ENV.enableMail), false),
  };
  const anyService = SERVICES.some((service) => services[service]);

  const allowWrite = readBoolean(readString(env, ENV.allowWrite), false);
  const allowDestructive = readBoolean(readString(env, ENV.allowDestructive), false);
  const accessLevel = resolveAccessLevel(allowWrite, allowDestructive);

  if (allowDestructive && !allowWrite) {
    warnings.push(
      '"Onomkeerbare acties toestaan" staat aan, maar "Schrijven toestaan" niet. ' +
        'De schakelaar wordt genegeerd; de server blijft op alleen lezen.',
    );
  }
  if (allowWrite && !anyService) {
    warnings.push('"Schrijven toestaan" staat aan, maar er is geen dienst ingeschakeld.');
  }

  const appleId = readString(env, ENV.appleId) ?? '';
  if (anyService && !isValidAddress(appleId)) {
    throw new ConfigError(
      'Vul je Apple ID (het e-mailadres van je Apple-account) in bij de instellingen van de extensie.',
    );
  }

  let password = readString(env, ENV.password) ?? '';
  let passwordSource: Config['passwordSource'] = password ? 'instelling' : 'geen';
  if (!password && anyService) {
    password = lookupPassword(appleId) ?? '';
    if (password) passwordSource = 'keychain';
  }
  if (anyService && !password) {
    throw new ConfigError(
      'Er is geen app-specifiek wachtwoord ingesteld. Maak er een aan op account.apple.com ' +
        '(Inloggen en beveiliging > App-specifieke wachtwoorden) en vul het in bij de instellingen.',
    );
  }
  if (anyService && password.length < 8) {
    throw new ConfigError('Het app-specifieke wachtwoord is te kort. Gebruik het wachtwoord van account.apple.com.');
  }
  if (/[\r\n\0]/.test(password)) {
    throw new ConfigError('Het app-specifieke wachtwoord bevat ongeldige tekens.');
  }

  let mailAddress = readString(env, ENV.mailAddress) ?? appleId;
  if (services.mail && !isValidAddress(mailAddress)) {
    warnings.push('Het ingestelde mailadres is ongeldig; de Apple ID wordt gebruikt.');
    mailAddress = appleId;
  }

  let timezone = readString(env, ENV.timezone) ?? DEFAULT_TIMEZONE;
  if (!validTimezone(timezone)) {
    warnings.push(`Onbekende tijdzone "${timezone}"; ${DEFAULT_TIMEZONE} wordt gebruikt.`);
    timezone = DEFAULT_TIMEZONE;
  }

  const sendRequested = readBoolean(readString(env, ENV.allowMailSend), false);
  const { policy: recipients, invalid } = parseRecipients(readString(env, ENV.recipients));
  if (invalid.length > 0) {
    warnings.push(`Ongeldige ontvangers genegeerd: ${invalid.join(', ')}.`);
  }
  let mailSend = false;
  if (sendRequested) {
    if (!services.mail) {
      warnings.push('"Mail verzenden" staat aan, maar Mail is niet ingeschakeld. Verzenden blijft uit.');
    } else if (policyIsEmpty(recipients)) {
      warnings.push('"Mail verzenden" staat aan, maar de lijst met toegestane ontvangers is leeg. Verzenden blijft uit.');
    } else {
      mailSend = true;
      if (recipients.allowAll) {
        warnings.push('Toegestane ontvangers is "*": Claude mag naar elk adres mailen.');
      }
    }
  }

  const home = homedir();
  const downloadDir = readDirectory(env, ENV.downloadDir, resolve(home, 'Downloads'), warnings);
  const attachmentSourceDir = readDirectory(env, ENV.attachmentSourceDir, home, warnings);

  return {
    appleId,
    password,
    passwordSource,
    mailAddress,
    timezone,
    services,
    accessLevel,
    mailSend,
    recipients,
    downloadDir,
    attachmentSourceDir,
    warnings,
  };
}

/** One-line summary of the rights, used in logs and server instructions. */
export function describeRights(config: Config): string {
  const enabled = SERVICES.filter((service) => config.services[service]).map((service) => SERVICE_LABELS[service]);
  const parts = [
    `Diensten: ${enabled.length > 0 ? enabled.join(', ') : 'geen'}`,
    `Rechten: ${ACCESS_LEVEL_LABELS[config.accessLevel]}`,
  ];
  if (config.services.mail) parts.push(`Mail verzenden: ${config.mailSend ? 'aan' : 'uit'}`);
  return parts.join('. ');
}
