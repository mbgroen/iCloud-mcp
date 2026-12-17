# Changelog

Version numbers follow `MAJOR.MINOR.PATCH`:

- **MAJOR** (first number): large new functionality, or a change that makes
  existing settings or tools behave differently.
- **MINOR** (second number): a new, smaller feature.
- **PATCH** (third number): bug fixes only.

## 0.1.0 — first release (2026-12-17)

First release. A newly written TypeScript server; no code was taken from
existing iCloud MCP projects.

- Mail over IMAP/SMTP: list folders, search, read, save attachments, flag,
  move, trash, delete permanently, manage folders, drafts, send, reply and
  forward, with attachments.
- Calendar over CalDAV: list calendars, search events (with recurring events
  expanded), get, find free time, create, update, delete (whole series or a
  single occurrence).
- Contacts over CardDAV: search, get, create, update (keeping the photo and
  other fields), delete, contact groups.
- Permission model like the other mbgroen extensions: one switch per service,
  "Allow writing" and "Allow irreversible actions", plus a separate "Send
  mail" switch with a list of allowed recipients. Disabled tools are not
  visible and are checked again on every call.
- The password is filtered out of logs, errors and results. In Claude Code it
  can come from the macOS Keychain.
