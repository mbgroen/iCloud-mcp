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
      throw new Error('not used');
    },
    mail: () => {
      throw new Error('not used');
    },
    ...ctxOverride,
  } as Context;
  const server = createServer(c, context);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

describe('MCP server', () => {
  it('tools/list shows only allowed tools, with annotations', async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ['calendar_find_free_time', 'calendar_get_event', 'calendar_list_calendars', 'calendar_search_events', 'test_connection'],
    );
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
  });

  it('instructions state the access level', async () => {
    const client = await connect();
    expect(client.getInstructions()).toMatch(/Current access level: Read only/);
  });

  it('the password is removed from errors', async () => {
    const client = await connect();
    const result = await client.callTool({ name: 'calendar_list_calendars', arguments: {} });
    const text = JSON.stringify(result);
    expect(result.isError).toBe(true);
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain(Buffer.from(`test@icloud.com:${PASSWORD}`).toString('base64'));
    expect(text).toContain('[redacted]');
  });

  it('the password is removed from normal results', async () => {
    const client = await connect({
      calendar: () => ({ listCalendars: async () => [{ url: `https://x/${PASSWORD}/`, displayName: PASSWORD }] }) as never,
    });
    const result = await client.callTool({ name: 'calendar_list_calendars', arguments: {} });
    expect(JSON.stringify(result)).not.toContain(PASSWORD);
  });

  it('test_connection never returns the password', async () => {
    const client = await connect();
    const result = await client.callTool({ name: 'test_connection', arguments: { test: false } });
    const text = JSON.stringify(result);
    expect(text).not.toContain(PASSWORD);
    expect(text).toContain('"password\\": \\"set');
  });

  it('an unregistered tool does not exist for the host', async () => {
    const client = await connect();
    const result = await client.callTool({ name: 'calendar_delete_event', arguments: { id: 'x' } });
    expect(result.isError).toBe(true);
  });
});
