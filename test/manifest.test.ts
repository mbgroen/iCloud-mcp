import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { ALL_TOOLS } from '../src/tools/index.js';
import { SERVER_VERSION } from '../src/server.js';
import { ENV } from '../src/config.js';

const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));

describe('manifest', () => {
  it('versions match', () => {
    expect(manifest.version).toBe(pkg.version);
    expect(SERVER_VERSION).toBe(pkg.version);
  });

  it('lists exactly the tools the server knows', () => {
    expect(manifest.tools.map((t: { name: string }) => t.name)).toEqual(ALL_TOOLS.map((t) => t.name));
  });

  it('passes every setting as a known environment variable', () => {
    const env = manifest.server.mcp_config.env as Record<string, string>;
    expect(Object.keys(env).sort()).toEqual(Object.values(ENV).sort());
    for (const value of Object.values(env)) {
      const key = /^\$\{user_config\.(\w+)\}$/.exec(value)?.[1];
      expect(key && manifest.user_config[key]).toBeTruthy();
    }
  });

  it('the password is sensitive; everything except Calendar is off by default', () => {
    const uc = manifest.user_config;
    expect(uc.app_password.sensitive).toBe(true);
    expect(uc.enable_calendar.default).toBe(true);
    for (const key of ['enable_contacts', 'enable_mail', 'allow_write', 'allow_destructive', 'allow_mail_send']) {
      expect(uc[key].default).toBe(false);
    }
  });
});
