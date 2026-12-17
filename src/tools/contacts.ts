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
  value: z.string().min(1).max(500),
  label: z.string().max(50).optional().describe('Label: home, work, mobile, iphone, main, other, or custom text.'),
});

const address = z.object({
  label: z.string().max(50).optional().describe('Label: home, work or custom text.'),
  street: z.string().max(500).optional(),
  city: z.string().max(200).optional(),
  region: z.string().max(200).optional(),
  postal_code: z.string().max(50).optional(),
  country: z.string().max(200).optional(),
});

const contactFields = {
  first_name: z.string().max(200).optional(),
  last_name: z.string().max(200).optional(),
  nickname: z.string().max(200).optional(),
  organization: z.string().max(500).optional(),
  department: z.string().max(500).optional(),
  job_title: z.string().max(500).optional(),
  emails: z.array(typed).max(20).optional().describe('Replaces all email addresses. An empty list clears them.'),
  phones: z.array(typed).max(20).optional().describe('Replaces all phone numbers. An empty list clears them.'),
  addresses: z.array(address).max(10).optional().describe('Replaces all addresses. An empty list clears them.'),
  birthday: z.string().optional().describe('YYYY-MM-DD. Empty text clears it.'),
  note: z.string().max(20_000).optional(),
  websites: z.array(z.string().max(2000)).max(10).optional().describe('Replaces all websites.'),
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
    if (!found) throw new ToolError(`Contact "${id}" not found.`);
    return found.uid;
  });
}

export const contactTools = [
  defineTool({
    name: 'contacts_search',
    title: 'Search contacts',
    description:
      'Finds contacts by name, organization, email address or phone number (digits are compared on their own). ' +
      'Without a query you get the first contacts alphabetically.',
    service: 'contacts',
    access: 'read',
    idempotent: true,
    inputSchema: {
      query: z.string().optional().describe('Text to search for.'),
      max: z.number().int().min(1).max(200).optional().describe('Maximum number of results, default 25.'),
    },
    handler: async (ctx, args) => {
      const all = await contacts(ctx);
      const needle = args.query?.trim().toLowerCase() ?? '';
      const needleDigits = digits(needle);
      const matches = all
        .filter((c) => {
          if (!needle) return true;
          const text = [c.name, c.nickname, c.organization, ...c.emails.map((e) => e.value)]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (text.includes(needle)) return true;
          return needleDigits.length >= 4 && c.phones.some((t) => digits(t.value).includes(needleDigits.replace(/^0+/, '')));
        })
        .sort((a, b) => a.name.localeCompare(b.name));
      const max = args.max ?? 25;
      return {
        total: matches.length,
        contacts: matches.slice(0, max).map((c) => ({
          id: c.id,
          name: c.name,
          organization: c.organization,
          emails: c.emails,
          phones: c.phones,
        })),
      };
    },
  }),

  defineTool({
    name: 'contacts_get',
    title: 'Get contact',
    description: 'Gets all details of one contact.',
    service: 'contacts',
    access: 'read',
    idempotent: true,
    inputSchema: { id: z.string().min(1).describe('Id from contacts_search.') },
    handler: async (ctx, args) => {
      const card = await ctx.contacts().getCard(args.id);
      if (isGroup(card.data as string)) throw new ToolError('This is a group. Use contacts_list_groups.');
      return contactInfo(card.data as string, card.url);
    },
  }),

  defineTool({
    name: 'contacts_create',
    title: 'Create contact',
    description: 'Creates a new contact. Give at least a name, organization or email address.',
    service: 'contacts',
    access: 'write',
    inputSchema: contactFields,
    summarize: (args) => `Create contact "${[args.first_name, args.last_name].filter(Boolean).join(' ') || args.organization || ''}"`,
    handler: async (ctx, args) => {
      const { uid, vcf } = newCard(args);
      const id = await ctx.contacts().create(uid, vcf);
      return { created: true, contact: contactInfo(vcf, id) };
    },
  }),

  defineTool({
    name: 'contacts_update',
    title: 'Update contact',
    description:
      'Changes a contact. Only the given fields change; lists (emails, phones, addresses, websites) are replaced ' +
      'as a whole. The photo and other details are kept.',
    service: 'contacts',
    access: 'write',
    inputSchema: { id: z.string().min(1).describe('Contact id.'), ...contactFields },
    summarize: () => 'Update contact',
    handler: async (ctx, args) => {
      const { id, ...changes } = args;
      const store = ctx.contacts();
      const card = await store.getCard(id);
      if (isGroup(card.data as string)) throw new ToolError('This is a group. Use contacts_update_group.');
      const vcf = serializeCard(applyContact(parseCard(card.data as string), changes));
      await store.update(card, vcf);
      return { updated: true, contact: contactInfo(vcf, card.url) };
    },
  }),

  defineTool({
    name: 'contacts_delete',
    title: 'Delete contact',
    description: 'Deletes a contact permanently, from all your devices.',
    service: 'contacts',
    access: 'full',
    destructive: true,
    inputSchema: { id: z.string().min(1).describe('Contact id.') },
    summarize: () => 'Permanently delete the contact',
    handler: async (ctx, args) => {
      const store = ctx.contacts();
      const card = await store.getCard(args.id);
      if (isGroup(card.data as string)) throw new ToolError('This is a group. Use contacts_delete_group.');
      const info = contactInfo(card.data as string, card.url);
      await store.remove(card);
      return { deleted: info.name };
    },
  }),

  defineTool({
    name: 'contacts_list_groups',
    title: 'List contact groups',
    description: 'Lists the contact groups with their members.',
    service: 'contacts',
    access: 'read',
    idempotent: true,
    inputSchema: {},
    handler: async (ctx) => {
      const cards = await ctx.contacts().allCards();
      const people = new Map(
        cards.filter((c) => !isGroup(c.data as string)).map((c) => {
          const info = contactInfo(c.data as string, c.url);
          return [info.uid.toUpperCase(), { id: info.id, name: info.name }] as const;
        }),
      );
      return {
        groups: cards
          .filter((c) => isGroup(c.data as string))
          .map((c) => {
            const group = groupInfo(c.data as string, c.url);
            return {
              id: group.id,
              name: group.name,
              members: group.members.map((uid) => people.get(uid.toUpperCase()) ?? { uid, name: '(unknown)' }),
            };
          }),
      };
    },
  }),

  defineTool({
    name: 'contacts_create_group',
    title: 'Create contact group',
    description: 'Creates a contact group, optionally with members right away.',
    service: 'contacts',
    access: 'write',
    inputSchema: {
      name: z.string().min(1).max(200),
      members: z.array(z.string()).max(500).optional().describe('Contact ids.'),
    },
    summarize: (args) => `Create contact group "${args.name}"`,
    handler: async (ctx, args) => {
      const members = await uidsFor(ctx, args.members);
      const { uid, vcf } = newGroup(args.name);
      const withMembers = members.length > 0 ? updateGroup(vcf, { add: members }) : vcf;
      const id = await ctx.contacts().create(uid, withMembers);
      return { created: true, group: groupInfo(withMembers, id) };
    },
  }),

  defineTool({
    name: 'contacts_update_group',
    title: 'Update contact group',
    description: 'Renames a group and/or adds or removes members. The contacts themselves are kept.',
    service: 'contacts',
    access: 'write',
    inputSchema: {
      id: z.string().min(1).describe('Group id.'),
      name: z.string().max(200).optional(),
      add: z.array(z.string()).max(500).optional().describe('Contact ids to add.'),
      remove: z.array(z.string()).max(500).optional().describe('Contact ids to take out of the group.'),
    },
    summarize: () => 'Update contact group',
    handler: async (ctx, args) => {
      const store = ctx.contacts();
      const card = await store.getCard(args.id);
      if (!isGroup(card.data as string)) throw new ToolError('This is not a group.');
      const vcf = updateGroup(card.data as string, {
        name: args.name,
        add: await uidsFor(ctx, args.add),
        remove: await uidsFor(ctx, args.remove),
      });
      await store.update(card, vcf);
      return { updated: true, group: groupInfo(vcf, card.url) };
    },
  }),

  defineTool({
    name: 'contacts_delete_group',
    title: 'Delete contact group',
    description: 'Deletes a contact group permanently. The contacts in the group are kept.',
    service: 'contacts',
    access: 'full',
    destructive: true,
    inputSchema: { id: z.string().min(1).describe('Group id.') },
    summarize: () => 'Permanently delete the contact group',
    handler: async (ctx, args) => {
      const store = ctx.contacts();
      const card = await store.getCard(args.id);
      if (!isGroup(card.data as string)) throw new ToolError('This is not a group.');
      const name = groupInfo(card.data as string, card.url).name;
      await store.remove(card);
      return { deleted: name };
    },
  }),
];
