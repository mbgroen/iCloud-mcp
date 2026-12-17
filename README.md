# iCloud Mail, Calendar and Contacts for Claude

An MCP server that lets Claude work directly with your iCloud mail, calendar
and contacts. Install it as an extension in Claude Desktop (`.mcpb`, double-click)
or use it from Claude Code.

The server talks to iCloud through the open standards:

| Service | Protocol | Server |
|---|---|---|
| Mail | IMAP and SMTP | `imap.mail.me.com:993`, `smtp.mail.me.com:587` |
| Calendar | CalDAV | `caldav.icloud.com` |
| Contacts | CardDAV | `contacts.icloud.com` |

No extra app, helper or Apple utility is needed, and nothing goes through
anyone other than Apple.

## Installation

### 1. Create an app-specific password

Never use your regular Apple Account password. An app-specific password can
be revoked on its own at any time.

1. Go to [account.apple.com](https://account.apple.com) and sign in.
2. Choose **Sign-In and Security** > **App-Specific Passwords**.
3. Click **+**, give it a name (for example "Claude") and copy the password
   (format `abcd-efgh-ijkl-mnop`).

Two-factor authentication must be on; otherwise Apple does not offer this
option.

### 2a. Claude Desktop

1. Download `icloud-mcp-<version>.mcpb` from the latest
   [release](https://github.com/mbgroen/iCloud-mcp/releases/latest) and
   double-click it (or drag it to Claude Desktop > Settings > Extensions).
2. Click **Install** and fill in the settings (see below). At a minimum: your
   Apple ID and the app-specific password.
3. Ask Claude: *"Use test_connection"*. You see which services and permissions
   are on, and whether the connection to iCloud works.

Claude Desktop stores the password encrypted (sensitive setting).

### 2b. Claude Code

Claude Code cannot install a `.mcpb`, but it can use the same server. First
install the extension in Claude Desktop (step 2a), or unpack the `.mcpb` (it is
a zip file). Then put the password in the macOS Keychain, so it is not in a
configuration file:

```bash
security add-generic-password -s icloud-mcp -a you@icloud.com -w
```

(macOS then asks for the password.) Add the server:

```bash
claude mcp add icloud --scope user -e ICLOUD_APPLE_ID=you@icloud.com -e ICLOUD_ENABLE_MAIL=true -e ICLOUD_ENABLE_CONTACTS=true -- node "$HOME/Library/Application Support/Claude/Claude Extensions/local.mcpb.mbgroen.icloud-mcp/server/index.js"
```

Pass the switches as `-e NAME=true` (table below). A switch you leave out keeps
its default. Node.js 20 or newer must be installed.

## Settings and permissions

As with the other extensions (e-Boekhouden, UniFi), you turn on per service
what Claude may see, and two global switches decide whether Claude may change
and delete. Sending is a separate switch with its own list of allowed
recipients.

**When a switch is off, the matching tools are not even visible to Claude.**
The server also checks the permissions again on every call.

| Setting | Environment variable | Default | Meaning |
|---|---|---|---|
| Apple ID | `ICLOUD_APPLE_ID` | (required) | The email address of your Apple Account |
| App-specific password | `ICLOUD_APP_PASSWORD` | (required) | Sensitive; in Claude Code via the Keychain |
| Mail address | `ICLOUD_MAIL_ADDRESS` | Apple ID | Only when your iCloud mail address differs |
| Time zone | `ICLOUD_TIMEZONE` | `Europe/Amsterdam` | For times without a time zone |
| Enable Calendar | `ICLOUD_ENABLE_CALENDAR` | **on** | Read the calendar |
| Enable Contacts | `ICLOUD_ENABLE_CONTACTS` | off | Read contacts |
| Enable Mail | `ICLOUD_ENABLE_MAIL` | off | Read mail, save attachments |
| Allow writing | `ICLOUD_ALLOW_WRITE` | off | Create, change, move to trash |
| Allow irreversible actions | `ICLOUD_ALLOW_DESTRUCTIVE` | off | Delete permanently (only with writing on) |
| Send mail | `ICLOUD_ALLOW_MAIL_SEND` | off | Send, reply, forward |
| Allowed recipients | `ICLOUD_MAIL_ALLOWED_RECIPIENTS` | empty | Required for sending |
| Download folder | `ICLOUD_DOWNLOAD_DIR` | `~/Downloads` | Where attachments are saved |
| Attachment folder | `ICLOUD_ATTACHMENT_SOURCE_DIR` | `~` | Where attachments to send may come from |

### Rules

- **Everything is off except "Enable Calendar"** (read only).
- **Writing and deleting only apply to services that are on.**
- **Irreversible without writing is ignored.** With only "Allow irreversible
  actions" on, the server stays read-only and logs a warning.
- **Sending without a valid recipient list stays off.** The server still starts,
  logs a warning and shows no send tools. The same goes when Mail itself is off.
- **Sending is separate from writing.** With only "Send mail" on, Claude can send
  mail but cannot save drafts or move mail.
- **Allowed recipients** are exact addresses (`jane@example.com`) or whole
  domains (`@example.com`), separated by commas. They apply to To, Cc and Bcc.
  `*` allows anyone; that is not recommended and gives a warning.
- **An invalid value never grants more rights.** Only `true`/`false` (or
  `yes`/`no`, `1`/`0`, `on`/`off`) are recognized; anything else counts as the
  default.
- **The password never shows up anywhere.** Logs, error messages and tool
  results pass through a filter that replaces the password (also in Base64 or
  URL encoding) with `[redacted]`.
- **Confirmation.** Before sending and before permanent deletion the server asks
  for confirmation, if the host supports it (MCP elicitation). If it does not,
  the approval prompt Claude itself shows per tool applies.
- **Sending attachments** only works with files from the "Attachment folder",
  and never from hidden folders (such as `~/.ssh`) or `~/Library`, not even
  through a symbolic link. That way an instruction in an incoming email cannot
  make Claude send keys or app data.

### Which switch unlocks which tools

| Tool | Service | Needs |
|---|---|---|
| `test_connection` | general | always |
| `calendar_list_calendars`, `calendar_search_events`, `calendar_get_event`, `calendar_find_free_time` | Calendar | Enable Calendar |
| `calendar_create_event`, `calendar_update_event` | Calendar | + Allow writing |
| `calendar_delete_event` (whole series or one occurrence) | Calendar | + Irreversible |
| `contacts_search`, `contacts_get`, `contacts_list_groups` | Contacts | Enable Contacts |
| `contacts_create`, `contacts_update`, `contacts_create_group`, `contacts_update_group` | Contacts | + Allow writing |
| `contacts_delete`, `contacts_delete_group` | Contacts | + Irreversible |
| `mail_list_folders`, `mail_search`, `mail_read`, `mail_save_attachment` | Mail | Enable Mail |
| `mail_set_flags`, `mail_move`, `mail_trash`, `mail_create_folder`, `mail_rename_folder`, `mail_create_draft` | Mail | + Allow writing |
| `mail_delete_permanently`, `mail_delete_folder` | Mail | + Irreversible |
| `mail_send` | Mail | + Send mail + recipients |
| `mail_reply`, `mail_forward` | Mail | + Send mail + recipients, or + Allow writing (as a draft only, `as_draft: true`) |

### Tested: tools per profile

`node scripts/profiles.mjs` starts the built server with a fake account and
requests `tools/list` over MCP:

- **A**: default
- **B**: read everything
- **C**: read and write, no deleting
- **D**: Mail read with "Send mail" on but no recipients
- **E**: everything on

| Profile | A | B | C | D | E |
|---|:-:|:-:|:-:|:-:|:-:|
| Number of tools | 5 | 12 | 26 | 5 | 32 |

## Known limitations

- **Reminders, Notes, iCloud Drive and Photos** are not available. Apple offers
  no open interface for them that works with an app-specific password. New
  reminders (since iOS 13) are no longer stored in CalDAV.
- **Attendees**: this extension does not send invitations. Events that already
  have attendees cannot be changed; do that in the Calendar app. Deleting does
  work, and iCloud may then notify the organizer.
- **Recurring events**: a change applies to the whole series. Deleting a single
  occurrence works (`occurrence_id`); moving a single occurrence does not yet.
- **Mail**: messages are at most 20 MB, including attachments. Mail Drop for
  larger files does not work over SMTP. Searching works per folder.
- **Sent mail**: iCloud usually files a copy in Sent itself. If that does not
  happen within a few seconds, the server adds the copy. The result says which
  of the two happened.
- **Contacts**: only the default iCloud address book. Searching loads the whole
  address book (cached for one minute), which takes a moment for very large
  address books.
- **Confirmation prompt**: only works in hosts that support MCP elicitation.

## Development

```bash
npm install
npm test          # unit tests (vitest)
npm run lint      # eslint + typecheck
npm run bundle    # dist/index.js and dist/icloud-mcp-<version>.mcpb
node scripts/profiles.mjs   # tools/list per settings profile
```

The tests do not use a real iCloud account.

### Making a release

Version numbers follow `MAJOR.MINOR.PATCH`: the first number for large new
functionality, the second for a smaller new feature, the third for bug fixes.

1. Put the new number in `package.json`, `manifest.json` and `SERVER_VERSION`
   in `src/server.ts` (a test checks that they match).
2. Add a section at the top of `CHANGELOG.md`:
   `## 0.2.0 — short title (YYYY-MM-DD)`.
3. Commit, and push a tag:

   ```bash
   git tag -a v0.2.0 -m "v0.2.0" && git push origin main v0.2.0
   ```

The *Release* workflow tests and bundles the code, creates the GitHub release
with the notes from the CHANGELOG, and attaches `icloud-mcp-<version>.mcpb` and
`SHA256SUMS.txt`. If the tag does not match the version in the files, the
workflow stops without a release.

### Layout

| Folder | Contents |
|---|---|
| `src/config.ts` | Switches to permissions (read, write, full), recipients, warnings |
| `src/server.ts` | Which tools are registered, the check on every call, confirmation, filtering secrets |
| `src/tools/` | The tools per service |
| `src/icloud/` | IMAP/SMTP, CalDAV/CardDAV, iCalendar, vCard, time zones |
| `scripts/` | Build, pack, icon, profile test |

## License

MIT. See [LICENSE](LICENSE). The licenses of the bundled libraries are in
`THIRD_PARTY_NOTICES.md` inside the bundle (generated by `npm run build`).

This extension is an independent project and is not affiliated with Apple.
iCloud is a trademark of Apple Inc.
