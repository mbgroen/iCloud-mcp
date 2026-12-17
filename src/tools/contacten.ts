/**
 * Contacts tools (CardDAV). Contacts and groups are identified by the URL of
 * their card (`id`).
 */

import { z } from 'zod';
import { defineTool } from './types.js';
import { ToolError } from './shared.js';
import {
  applyContact,
  contactInfo,
  groupInfo,
  isGroup,
  newCard,
  newGroup,
  parseCard,
  serializeCard,
  updateGroup,
  type ContactInfo,
} from '../icloud/vcard.js';
import type { Context } from '../context.js';

const typed = z.object({
  waarde: z.string().min(1).max(500),
  type: z.string().max(50).optional().describe('Label: thuis, werk, mobiel, iphone, hoofdnummer, overig, of eigen tekst.'),
});

const address = z.object({
  type: z.string().max(50).optional().describe('Label: thuis, werk of eigen tekst.'),
  straat: z.string().max(500).optional(),
  plaats: z.string().max(200).optional(),
  provincie: z.string().max(200).optional(),
  postcode: z.string().max(50).optional(),
  land: z.string().max(200).optional(),
});

const contactFields = {
  voornaam: z.string().max(200).optional(),
  achternaam: z.string().max(200).optional(),
  bijnaam: z.string().max(200).optional(),
  organisatie: z.string().max(500).optional(),
  afdeling: z.string().max(500).optional(),
  functie: z.string().max(500).optional(),
  emails: z.array(typed).max(20).optional().describe('Vervangt alle e-mailadressen. Lege lijst wist ze.'),
  telefoons: z.array(typed).max(20).optional().describe('Vervangt alle telefoonnummers. Lege lijst wist ze.'),
  adressen: z.array(address).max(10).optional().describe('Vervangt alle adressen. Lege lijst wist ze.'),
  verjaardag: z.string().optional().describe('JJJJ-MM-DD. Lege tekst wist hem.'),
  notitie: z.string().max(20_000).optional(),
  websites: z.array(z.string().max(2000)).max(10).optional().describe('Vervangt alle websites.'),
};

async function contacts(ctx: Context): Promise<ContactInfo[]> {
  const cards = await ctx.contacts().allCards();
  return cards.filter((c) => !isGroup(c.data as string)).map((c) => contactInfo(c.data as string, c.url));
}

const digits = (value: string) => value.replace(/\D/g, '');

/** Maps contact ids (or UIDs) to UIDs, for group membership. */
async function uidsFor(ctx: Context, ids: string[] | undefined): Promise<string[]> {
  if (!ids || ids.length === 0) return [];
  const all = await contacts(ctx);
  return ids.map((id) => {
    const found = all.find((c) => c.id === id || c.uid.toUpperCase() === id.toUpperCase());
    if (!found) throw new ToolError(`Contact "${id}" niet gevonden.`);
    return found.uid;
  });
}

export const contactenTools = [
  defineTool({
    name: 'contacten_zoeken',
    title: 'Contacten zoeken',
    description:
      'Zoekt contacten op naam, organisatie, e-mailadres of telefoonnummer (cijfers worden los vergeleken). ' +
      'Zonder zoekterm krijg je de eerste contacten op alfabet.',
    service: 'contacten',
    access: 'lezen',
    idempotent: true,
    inputSchema: {
      zoekterm: z.string().optional().describe('Tekst om op te zoeken.'),
      max: z.number().int().min(1).max(200).optional().describe('Maximaal aantal resultaten, standaard 25.'),
    },
    handler: async (ctx, args) => {
      const all = await contacts(ctx);
      const needle = args.zoekterm?.trim().toLowerCase() ?? '';
      const needleDigits = digits(needle);
      const matches = all
        .filter((c) => {
          if (!needle) return true;
          const text = [c.naam, c.bijnaam, c.organisatie, ...c.emails.map((e) => e.waarde)]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (text.includes(needle)) return true;
          return needleDigits.length >= 4 && c.telefoons.some((t) => digits(t.waarde).includes(needleDigits.replace(/^0+/, '')));
        })
        .sort((a, b) => a.naam.localeCompare(b.naam, 'nl'));
      const max = args.max ?? 25;
      return {
        totaal: matches.length,
        contacten: matches.slice(0, max).map((c) => ({
          id: c.id,
          naam: c.naam,
          organisatie: c.organisatie,
          emails: c.emails,
          telefoons: c.telefoons,
        })),
      };
    },
  }),

  defineTool({
    name: 'contact_ophalen',
    title: 'Contact ophalen',
    description: 'Haalt alle gegevens van één contact op.',
    service: 'contacten',
    access: 'lezen',
    idempotent: true,
    inputSchema: { id: z.string().min(1).describe('Id uit contacten_zoeken.') },
    handler: async (ctx, args) => {
      const card = await ctx.contacts().getCard(args.id);
      if (isGroup(card.data as string)) throw new ToolError('Dit is een groep. Gebruik contactgroepen_lijst.');
      return contactInfo(card.data as string, card.url);
    },
  }),

  defineTool({
    name: 'contact_aanmaken',
    title: 'Contact aanmaken',
    description: 'Maakt een nieuw contact. Geef minstens een naam, organisatie of e-mailadres.',
    service: 'contacten',
    access: 'schrijven',
    inputSchema: contactFields,
    summarize: (args) => `Contact "${[args.voornaam, args.achternaam].filter(Boolean).join(' ') || args.organisatie || ''}" aanmaken`,
    handler: async (ctx, args) => {
      const { uid, vcf } = newCard(args);
      const id = await ctx.contacts().create(uid, vcf);
      return { aangemaakt: true, contact: contactInfo(vcf, id) };
    },
  }),

  defineTool({
    name: 'contact_bijwerken',
    title: 'Contact bijwerken',
    description:
      'Wijzigt een contact. Alleen opgegeven velden veranderen; lijsten (emails, telefoons, adressen, websites) ' +
      'worden in hun geheel vervangen. Foto en andere gegevens blijven behouden.',
    service: 'contacten',
    access: 'schrijven',
    inputSchema: { id: z.string().min(1).describe('Id van het contact.'), ...contactFields },
    summarize: () => 'Contact bijwerken',
    handler: async (ctx, args) => {
      const { id, ...changes } = args;
      const store = ctx.contacts();
      const card = await store.getCard(id);
      if (isGroup(card.data as string)) throw new ToolError('Dit is een groep. Gebruik contactgroep_bijwerken.');
      const vcf = serializeCard(applyContact(parseCard(card.data as string), changes));
      await store.update(card, vcf);
      return { bijgewerkt: true, contact: contactInfo(vcf, card.url) };
    },
  }),

  defineTool({
    name: 'contact_verwijderen',
    title: 'Contact verwijderen',
    description: 'Verwijdert een contact definitief van al je apparaten.',
    service: 'contacten',
    access: 'volledig',
    destructive: true,
    inputSchema: { id: z.string().min(1).describe('Id van het contact.') },
    summarize: () => 'Contact definitief verwijderen',
    handler: async (ctx, args) => {
      const store = ctx.contacts();
      const card = await store.getCard(args.id);
      if (isGroup(card.data as string)) throw new ToolError('Dit is een groep. Gebruik contactgroep_verwijderen.');
      const info = contactInfo(card.data as string, card.url);
      await store.remove(card);
      return { verwijderd: info.naam };
    },
  }),

  defineTool({
    name: 'contactgroepen_lijst',
    title: 'Contactgroepen tonen',
    description: 'Toont de contactgroepen met hun leden.',
    service: 'contacten',
    access: 'lezen',
    idempotent: true,
    inputSchema: {},
    handler: async (ctx) => {
      const cards = await ctx.contacts().allCards();
      const people = new Map(
        cards.filter((c) => !isGroup(c.data as string)).map((c) => {
          const info = contactInfo(c.data as string, c.url);
          return [info.uid.toUpperCase(), { id: info.id, naam: info.naam }] as const;
        }),
      );
      return {
        groepen: cards
          .filter((c) => isGroup(c.data as string))
          .map((c) => {
            const group = groupInfo(c.data as string, c.url);
            return {
              id: group.id,
              naam: group.naam,
              leden: group.leden.map((uid) => people.get(uid.toUpperCase()) ?? { uid, naam: '(onbekend)' }),
            };
          }),
      };
    },
  }),

  defineTool({
    name: 'contactgroep_aanmaken',
    title: 'Contactgroep aanmaken',
    description: 'Maakt een contactgroep, eventueel meteen met leden.',
    service: 'contacten',
    access: 'schrijven',
    inputSchema: {
      naam: z.string().min(1).max(200),
      leden: z.array(z.string()).max(500).optional().describe('Ids van contacten.'),
    },
    summarize: (args) => `Contactgroep "${args.naam}" aanmaken`,
    handler: async (ctx, args) => {
      const members = await uidsFor(ctx, args.leden);
      const { uid, vcf } = newGroup(args.naam);
      const withMembers = members.length > 0 ? updateGroup(vcf, { toevoegen: members }) : vcf;
      const id = await ctx.contacts().create(uid, withMembers);
      return { aangemaakt: true, groep: groupInfo(withMembers, id) };
    },
  }),

  defineTool({
    name: 'contactgroep_bijwerken',
    title: 'Contactgroep bijwerken',
    description: 'Hernoemt een groep en/of voegt leden toe of haalt ze eruit. De contacten zelf blijven bestaan.',
    service: 'contacten',
    access: 'schrijven',
    inputSchema: {
      id: z.string().min(1).describe('Id van de groep.'),
      naam: z.string().max(200).optional(),
      toevoegen: z.array(z.string()).max(500).optional().describe('Ids van contacten om toe te voegen.'),
      verwijderen: z.array(z.string()).max(500).optional().describe('Ids van contacten om uit de groep te halen.'),
    },
    summarize: () => 'Contactgroep bijwerken',
    handler: async (ctx, args) => {
      const store = ctx.contacts();
      const card = await store.getCard(args.id);
      if (!isGroup(card.data as string)) throw new ToolError('Dit is geen groep.');
      const vcf = updateGroup(card.data as string, {
        naam: args.naam,
        toevoegen: await uidsFor(ctx, args.toevoegen),
        verwijderen: await uidsFor(ctx, args.verwijderen),
      });
      await store.update(card, vcf);
      return { bijgewerkt: true, groep: groupInfo(vcf, card.url) };
    },
  }),

  defineTool({
    name: 'contactgroep_verwijderen',
    title: 'Contactgroep verwijderen',
    description: 'Verwijdert een contactgroep definitief. De contacten in de groep blijven bestaan.',
    service: 'contacten',
    access: 'volledig',
    destructive: true,
    inputSchema: { id: z.string().min(1).describe('Id van de groep.') },
    summarize: () => 'Contactgroep definitief verwijderen',
    handler: async (ctx, args) => {
      const store = ctx.contacts();
      const card = await store.getCard(args.id);
      if (!isGroup(card.data as string)) throw new ToolError('Dit is geen groep.');
      const name = groupInfo(card.data as string, card.url).naam;
      await store.remove(card);
      return { verwijderd: name };
    },
  }),
];
