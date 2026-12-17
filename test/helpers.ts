import { loadConfig, type Config } from '../src/config.js';

export const BASE_ENV = {
  ICLOUD_APPLE_ID: 'test@icloud.com',
  ICLOUD_APP_PASSWORD: 'abcd-efgh-ijkl-mnop',
};

export function config(extra: Record<string, string> = {}): Config {
  return loadConfig({ ...BASE_ENV, ...extra });
}
