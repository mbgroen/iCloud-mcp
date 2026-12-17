/**
 * Everything a tool handler needs: the configuration and lazily created
 * connections to the three iCloud services. Nothing connects until a tool
 * actually needs it, so listing tools never touches the network.
 */

import type { Config } from './config.js';
import { CalendarStore, ContactStore } from './icloud/dav.js';
import { MailStore } from './icloud/mail.js';

export interface Context {
  config: Config;
  calendar(): CalendarStore;
  contacts(): ContactStore;
  mail(): MailStore;
}

export function createContext(config: Config): Context {
  let calendar: CalendarStore | undefined;
  let contacts: ContactStore | undefined;
  let mail: MailStore | undefined;
  return {
    config,
    calendar: () => (calendar ??= new CalendarStore(config.appleId, config.password)),
    contacts: () => (contacts ??= new ContactStore(config.appleId, config.password)),
    mail: () => (mail ??= new MailStore(config.mailAddress, config.password)),
  };
}
