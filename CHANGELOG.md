# Changelog

Versienummers volgen `MAJOR.MINOR.PATCH`:

- **MAJOR** (eerste getal): grote nieuwe functionaliteit, of een wijziging
  waarbij bestaande instellingen of tools anders werken.
- **MINOR** (tweede getal): een nieuwe, kleinere functie.
- **PATCH** (derde getal): alleen bugfixes.

## 0.1.0 — eerste versie (2026-12-17)

Eerste versie. Een nieuw geschreven TypeScript-server; er is geen code
overgenomen van bestaande iCloud-MCP-projecten.

- Mail via IMAP/SMTP: mappen, zoeken, lezen, bijlagen opslaan, markeren,
  verplaatsen, prullenbak, definitief verwijderen, mappen beheren, concepten,
  verzenden, beantwoorden en doorsturen, met bijlagen.
- Agenda via CalDAV: agenda's, afspraken zoeken (met terugkerende afspraken
  uitgevouwen), ophalen, vrije tijd zoeken, aanmaken, bijwerken, verwijderen
  (hele reeks of één keer).
- Contacten via CardDAV: zoeken, ophalen, aanmaken, bijwerken (zonder verlies
  van foto en andere velden), verwijderen, contactgroepen.
- Rechtenmodel zoals de andere mbgroen-extensies: een schakelaar per dienst,
  "Schrijven toestaan" en "Onomkeerbare acties toestaan", plus een aparte
  schakelaar "Mail verzenden" met een lijst van toegestane ontvangers.
  Uitgeschakelde tools zijn niet zichtbaar en worden bij elke aanroep opnieuw
  gecontroleerd.
- Het wachtwoord wordt uit logs, fouten en resultaten gefilterd. In Claude Code
  kan het uit de macOS-sleutelhanger komen.
