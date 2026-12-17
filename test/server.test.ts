import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/server.js';
import type { Context } from '../src/context.js';
import { config } from './helpers.js';

const PASSWORD = 'abcd-efgh-ijkl-mnop';

async function connect(ctxOverride?: Partial<Context>, extra: Record<string, string> = {}) {
  const c = config(extra);
  const context = {
    config: c,
    calendar: () => {
      throw new Error(`login failed for test@icloud.com:${PASSWORD} (Basic ${Buffer.from(`test@icloud.com:${PASSWORD}`).toString('base64')})`);
    },
    contacts: () => {
      throw new Error('niet gebruikt');
    },
    mail: () => {
      throw new Error('niet gebruikt');
    },
    ...ctxOverride,
  } as Context;
  const server = createServer(c, context);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

describe('MCP-server', () => {
  it('tools/list toont alleen toegestane tools, met annotaties', async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ['afspraak_ophalen', 'afspraken_zoeken', 'agenda_lijst', 'verbinding_testen', 'vrije_tijd_zoeken'],
    );
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
  });

  it('instructies noemen het rechtenniveau', async () => {
    const client = await connect();
    expect(client.getInstructions()).toMatch(/Huidig rechtenniveau: Alleen lezen/);
  });

  it('wachtwoord verdwijnt uit foutmeldingen', async () => {
    const client = await connect();
    const result = await client.callTool({ name: 'agenda_lijst', arguments: {} });
    const text = JSON.stringify(result);
    expect(result.isError).toBe(true);
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain(Buffer.from(`test@icloud.com:${PASSWORD}`).toString('base64'));
    expect(text).toContain('[verborgen]');
  });

  it('wachtwoord verdwijnt uit gewone resultaten', async () => {
    const client = await connect({
      calendar: () => ({ listCalendars: async () => [{ url: `https://x/${PASSWORD}/`, displayName: PASSWORD }] }) as never,
    });
    const result = await client.callTool({ name: 'agenda_lijst', arguments: {} });
    expect(JSON.stringify(result)).not.toContain(PASSWORD);
  });

  it('verbinding_testen geeft het wachtwoord nooit terug', async () => {
    const client = await connect();
    const result = await client.callTool({ name: 'verbinding_testen', arguments: { test: false } });
    const text = JSON.stringify(result);
    expect(text).not.toContain(PASSWORD);
    expect(text).toContain('ingesteld');
  });

  it('een niet-geregistreerde tool bestaat niet voor de host', async () => {
    const client = await connect();
    const result = await client.callTool({ name: 'afspraak_verwijderen', arguments: { id: 'x' } });
    expect(result.isError).toBe(true);
  });
});
