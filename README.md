# iCloud Mail, Agenda en Contacten voor Claude

Een MCP-server die Claude rechtstreeks laat werken met je iCloud-mail, -agenda
en -contacten. Te installeren als extensie in Claude Desktop (`.mcpb`, dubbelklikken)
en te gebruiken in Claude Code.

De server praat met iCloud via de open standaarden:

| Dienst | Protocol | Server |
|---|---|---|
| Mail | IMAP en SMTP | `imap.mail.me.com:993`, `smtp.mail.me.com:587` |
| Agenda | CalDAV | `caldav.icloud.com` |
| Contacten | CardDAV | `contacts.icloud.com` |

Er is geen extra app, helper of Apple-hulpprogramma nodig, en er gaat niets via
een andere partij dan Apple.

## Installatie

### 1. Maak een app-specifiek wachtwoord

Gebruik nooit je gewone Apple-wachtwoord. Een app-specifiek wachtwoord kun je
altijd los intrekken.

1. Ga naar [account.apple.com](https://account.apple.com) en log in.
2. Kies **Inloggen en beveiliging** > **App-specifieke wachtwoorden**.
3. Klik op **+**, geef het een naam (bijvoorbeeld "Claude") en kopieer het
   wachtwoord (vorm `abcd-efgh-ijkl-mnop`).

Twee-factor-authenticatie moet aan staan; anders biedt Apple deze optie niet.

### 2a. Claude Desktop

1. Download `icloud-mcp-<versie>.mcpb` bij de nieuwste
   [release](https://github.com/mbgroen/iCloud-mcp/releases/latest) en
   dubbelklik erop (of sleep het naar Claude Desktop > Instellingen > Extensies).
2. Klik op **Installeren** en vul de instellingen in (zie hieronder).
   Minimaal: Apple ID en het app-specifieke wachtwoord.
3. Vraag Claude: *"Gebruik verbinding_testen"*. Je ziet welke diensten en
   rechten aan staan, en of de verbinding met iCloud werkt.

Claude Desktop bewaart het wachtwoord versleuteld (gevoelige instelling).

### 2b. Claude Code

Claude Code kan geen `.mcpb` installeren, maar kan dezelfde server gebruiken.
Installeer de extensie eerst in Claude Desktop (stap 2a), of pak de `.mcpb` uit
(het is een zip-bestand). Zet daarna het wachtwoord in de macOS-sleutelhanger,
zodat het niet in een configuratiebestand staat:

```bash
security add-generic-password -s icloud-mcp -a jij@icloud.com -w
```

(macOS vraagt dan om het wachtwoord.) Voeg de server toe:

```bash
claude mcp add icloud --scope user -e ICLOUD_APPLE_ID=jij@icloud.com -e ICLOUD_ENABLE_MAIL=true -e ICLOUD_ENABLE_CONTACTS=true -- node "$HOME/Library/Application Support/Claude/Claude Extensions/local.mcpb.mbgroen.icloud-mcp/server/index.js"
```

De schakelaars geef je mee als `-e NAAM=true` (tabel hieronder). Laat je een
schakelaar weg, dan geldt de standaardwaarde. Node.js 20 of nieuwer moet
geïnstalleerd zijn.

## Instellingen en rechten

Net als bij de andere extensies (e-Boekhouden, UniFi) zet je per dienst aan wat
Claude mag zien, en bepalen twee algemene schakelaars of Claude mag wijzigen en
verwijderen. Verzenden is een aparte schakelaar met een eigen lijst van
toegestane ontvangers.

**Staat een schakelaar uit, dan zijn de bijbehorende tools niet eens zichtbaar
voor Claude.** Bij elke aanroep controleert de server de rechten bovendien
opnieuw.

| Instelling | Omgevingsvariabele | Standaard | Betekenis |
|---|---|---|---|
| Apple ID | `ICLOUD_APPLE_ID` | (verplicht) | Het e-mailadres van je Apple-account |
| App-specifiek wachtwoord | `ICLOUD_APP_PASSWORD` | (verplicht) | Gevoelig; in Claude Code via de sleutelhanger |
| Mailadres | `ICLOUD_MAIL_ADDRESS` | Apple ID | Alleen als je iCloud-mailadres afwijkt |
| Tijdzone | `ICLOUD_TIMEZONE` | `Europe/Amsterdam` | Voor tijden zonder tijdzone |
| Agenda inschakelen | `ICLOUD_ENABLE_CALENDAR` | **aan** | Agenda lezen |
| Contacten inschakelen | `ICLOUD_ENABLE_CONTACTS` | uit | Contacten lezen |
| Mail inschakelen | `ICLOUD_ENABLE_MAIL` | uit | Mail lezen, bijlagen opslaan |
| Schrijven toestaan | `ICLOUD_ALLOW_WRITE` | uit | Aanmaken, wijzigen, naar prullenbak |
| Onomkeerbare acties toestaan | `ICLOUD_ALLOW_DESTRUCTIVE` | uit | Definitief verwijderen (werkt alleen met Schrijven aan) |
| Mail verzenden | `ICLOUD_ALLOW_MAIL_SEND` | uit | Versturen, beantwoorden, doorsturen |
| Toegestane ontvangers | `ICLOUD_MAIL_ALLOWED_RECIPIENTS` | leeg | Verplicht om te verzenden |
| Downloadmap | `ICLOUD_DOWNLOAD_DIR` | `~/Downloads` | Waar bijlagen worden opgeslagen |
| Map voor bijlagen | `ICLOUD_ATTACHMENT_SOURCE_DIR` | `~` | Waar te versturen bijlagen vandaan mogen komen |

### Regels

- **Alles staat uit, behalve "Agenda inschakelen"** (alleen lezen).
- **Schrijven en verwijderen gelden alleen voor diensten die aan staan.**
- **Onomkeerbaar zonder Schrijven wordt genegeerd.** Staat alleen
  "Onomkeerbare acties" aan, dan blijft de server op alleen lezen en logt hij
  een waarschuwing.
- **Verzenden zonder geldige ontvangerslijst blijft uit.** De server start wel,
  logt een waarschuwing en toont geen verzendtools. Dat geldt ook als Mail zelf
  uit staat.
- **Verzenden staat los van schrijven.** Met alleen "Mail verzenden" aan kan
  Claude mailen, maar geen concepten opslaan of mail verplaatsen.
- **Toegestane ontvangers** zijn exacte adressen (`jan@voorbeeld.nl`) of hele
  domeinen (`@voorbeeld.nl`), gescheiden door komma's. Ze gelden voor Aan, Cc én
  Bcc. `*` staat iedereen toe; dat wordt afgeraden en geeft een waarschuwing.
- **Een ongeldige waarde geeft nooit meer rechten.** Alleen `true`/`false`
  (of `ja`/`nee`, `1`/`0`) worden herkend; al het andere telt als de standaard.
- **Het wachtwoord komt nergens terecht.** Logs, foutmeldingen en
  tool-resultaten gaan door een filter dat het wachtwoord (ook als Base64 of
  URL-codering) vervangt door `[verborgen]`.
- **Bevestiging.** Voor verzenden en definitief verwijderen vraagt de server
  eerst om bevestiging, als de host dat ondersteunt (MCP-elicitation).
  Ondersteunt de host dat niet, dan geldt de goedkeuringsvraag die Claude zelf
  per tool stelt.
- **Bijlagen versturen** kan alleen met bestanden uit de "Map voor bijlagen",
  en nooit uit verborgen mappen (zoals `~/.ssh`) of `~/Library`, ook niet via
  een symbolische link. Zo kan een instructie in een binnengekomen e-mail Claude
  geen sleutels of app-gegevens laten versturen.

### Welke schakelaar geeft welke tools vrij

| Tool | Dienst | Nodig |
|---|---|---|
| `verbinding_testen` | algemeen | altijd |
| `agenda_lijst`, `afspraken_zoeken`, `afspraak_ophalen`, `vrije_tijd_zoeken` | Agenda | Agenda inschakelen |
| `afspraak_aanmaken`, `afspraak_bijwerken` | Agenda | + Schrijven |
| `afspraak_verwijderen` (hele reeks of één keer) | Agenda | + Onomkeerbaar |
| `contacten_zoeken`, `contact_ophalen`, `contactgroepen_lijst` | Contacten | Contacten inschakelen |
| `contact_aanmaken`, `contact_bijwerken`, `contactgroep_aanmaken`, `contactgroep_bijwerken` | Contacten | + Schrijven |
| `contact_verwijderen`, `contactgroep_verwijderen` | Contacten | + Onomkeerbaar |
| `mail_mappen`, `mail_zoeken`, `mail_lezen`, `mail_bijlage_opslaan` | Mail | Mail inschakelen |
| `mail_markeren`, `mail_verplaatsen`, `mail_naar_prullenbak`, `mail_map_aanmaken`, `mail_map_hernoemen`, `mail_concept_maken` | Mail | + Schrijven |
| `mail_definitief_verwijderen`, `mail_map_verwijderen` | Mail | + Onomkeerbaar |
| `mail_verzenden` | Mail | + Mail verzenden + ontvangers |
| `mail_beantwoorden`, `mail_doorsturen` | Mail | + Mail verzenden + ontvangers, óf + Schrijven (alleen als concept, `als_concept: true`) |

### Getest: tools per profiel

`node scripts/profiles.mjs` start de gebouwde server met een nep-account en
vraagt via MCP `tools/list` op:

- **A**: standaard
- **B**: alles lezen
- **C**: lezen en schrijven, zonder verwijderen
- **D**: Mail lezen met "Mail verzenden" aan maar zonder ontvangers
- **E**: alles aan

| Profiel | A | B | C | D | E |
|---|:-:|:-:|:-:|:-:|:-:|
| Aantal tools | 5 | 12 | 26 | 5 | 32 |

## Bekende beperkingen

- **Herinneringen, Notities, iCloud Drive en Foto's** zijn niet beschikbaar.
  Apple biedt daarvoor geen open koppeling met een app-specifiek wachtwoord.
  Nieuwe herinneringen (sinds iOS 13) staan niet meer in CalDAV.
- **Genodigden**: deze extensie verstuurt geen uitnodigingen. Afspraken waar al
  genodigden in staan, kunnen niet worden gewijzigd; doe dat in de Agenda-app.
  Verwijderen kan wel, en dan kan iCloud de organisator inlichten.
- **Terugkerende afspraken**: wijzigen geldt voor de hele reeks. Eén keer
  verwijderen kan wel (`herhaling_id`); één keer verplaatsen nog niet.
- **Mail**: berichten zijn maximaal 20 MB, inclusief bijlagen. Mail Drop voor
  grotere bestanden werkt niet via SMTP. Zoeken gebeurt per map.
- **Verzonden mail**: iCloud zet een kopie meestal zelf in Verzonden. Gebeurt
  dat niet binnen een paar seconden, dan voegt de server de kopie toe. Het
  resultaat meldt welke van de twee gebeurde.
- **Contacten**: alleen het standaard-adresboek van iCloud. Zoeken laadt het hele
  adresboek (met één minuut cache), wat bij heel grote adresboeken even duurt.
- **Bevestigingsvraag**: werkt alleen in hosts die MCP-elicitation ondersteunen.

## Ontwikkelen

```bash
npm install
npm test          # unit tests (vitest)
npm run lint      # eslint + typecheck
npm run bundle    # dist/index.js en dist/icloud-mcp-<versie>.mcpb
node scripts/profiles.mjs   # tools/list per instellingsprofiel
```

De tests gebruiken geen echt iCloud-account.

### Een release maken

Versienummers volgen `MAJOR.MINOR.PATCH`: het eerste getal voor grote nieuwe
functionaliteit, het tweede voor een kleinere nieuwe functie, het derde voor
bugfixes.

1. Zet het nieuwe nummer in `package.json`, `manifest.json` en
   `SERVER_VERSION` in `src/server.ts` (een test bewaakt dat ze gelijk zijn).
2. Voeg bovenaan `CHANGELOG.md` een sectie toe:
   `## 0.2.0 — korte titel (JJJJ-MM-DD)`.
3. Commit, en push een tag:

   ```bash
   git tag -a v0.2.0 -m "v0.2.0" && git push origin main v0.2.0
   ```

De workflow *Release* test en bundelt de code, maakt de GitHub-release met de
tekst uit de CHANGELOG, en hangt `icloud-mcp-<versie>.mcpb` en
`SHA256SUMS.txt` eraan. Komt de tag niet overeen met de versie in de bestanden,
dan stopt de workflow zonder release. Opbouw:

| Map | Inhoud |
|---|---|
| `src/config.ts` | Schakelaars naar rechten (lezen, schrijven, volledig), ontvangers, waarschuwingen |
| `src/server.ts` | Welke tools geregistreerd worden, controle bij elke aanroep, bevestiging, filteren van geheimen |
| `src/tools/` | De tools per dienst |
| `src/icloud/` | IMAP/SMTP, CalDAV/CardDAV, iCalendar, vCard, tijdzones |
| `scripts/` | Bouwen, inpakken, icoon, profieltest |

## Licentie

MIT. Zie [LICENSE](LICENSE). De licenties van de gebundelde bibliotheken staan
in `THIRD_PARTY_NOTICES.md` in de bundle (gegenereerd door `npm run build`).

Deze extensie is een onafhankelijk project en is niet verbonden aan Apple.
iCloud is een handelsmerk van Apple Inc.
