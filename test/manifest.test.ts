import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { ALL_TOOLS } from '../src/tools/index.js';
import { SERVER_VERSION } from '../src/server.js';
import { ENV } from '../src/config.js';

const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));

describe('manifest', () => {
  it('versies zijn gelijk', () => {
    expect(manifest.version).toBe(pkg.version);
    expect(SERVER_VERSION).toBe(pkg.version);
  });

  it('noemt precies de tools die de server kent', () => {
    expect(manifest.tools.map((t: { name: string }) => t.name)).toEqual(ALL_TOOLS.map((t) => t.name));
  });

  it('geeft elke instelling door als bekende omgevingsvariabele', () => {
    const env = manifest.server.mcp_config.env as Record<string, string>;
    expect(Object.keys(env).sort()).toEqual(Object.values(ENV).sort());
    for (const value of Object.values(env)) {
      const key = /^\$\{user_config\.(\w+)\}$/.exec(value)?.[1];
      expect(key && manifest.user_config[key]).toBeTruthy();
    }
  });

  it('wachtwoord is gevoelig, alles behalve Agenda staat standaard uit', () => {
    const uc = manifest.user_config;
    expect(uc.app_password.sensitive).toBe(true);
    expect(uc.enable_calendar.default).toBe(true);
    for (const key of ['enable_contacts', 'enable_mail', 'allow_write', 'allow_destructive', 'allow_mail_send']) {
      expect(uc[key].default).toBe(false);
    }
  });
});
