import {
  isPublicMcpRequest,
  mcpRequestBudget,
} from '@mcp/mcp/public-discovery';
import { McpResourceUri } from '@mcp/mcp/resource-catalog';

describe('isPublicMcpRequest', () => {
  it.each(['ping', 'tools/list', 'resources/list'])(
    'allows unauthenticated MCP discovery method %s',
    (method) => {
      expect(isPublicMcpRequest({ jsonrpc: '2.0', method })).toBe(true);
    },
  );

  it.each(['initialize', 'server/discover', 'notifications/initialized'])(
    'requires a bearer token for %s so clients start OAuth on connect (#4950)',
    (method) => {
      expect(isPublicMcpRequest({ jsonrpc: '2.0', method })).toBe(false);
    },
  );

  it('allows reading only the public agent guide', () => {
    expect(
      isPublicMcpRequest({
        jsonrpc: '2.0',
        method: 'resources/read',
        params: { uri: McpResourceUri.AGENT_GUIDE },
      }),
    ).toBe(true);
    expect(
      isPublicMcpRequest({
        jsonrpc: '2.0',
        method: 'resources/read',
        params: { uri: McpResourceUri.VIDEO_ANALYTICS },
      }),
    ).toBe(false);
  });

  it.each([
    { jsonrpc: '2.0', method: 'tools/call', params: { name: 'create_post' } },
    { jsonrpc: '2.0', method: 'resources/subscribe' },
    { method: 'resources/list' },
    null,
  ])('keeps protected or malformed requests behind authentication', (body) => {
    expect(isPublicMcpRequest(body)).toBe(false);
  });
});

describe('tokenless MCP surface is listing only', () => {
  it('opens exactly ping, resources/list and tools/list, never a call', () => {
    const methods = [
      'initialize',
      'logging/setLevel',
      'ping',
      'prompts/get',
      'prompts/list',
      'resources/list',
      'resources/read',
      'resources/subscribe',
      'resources/templates/list',
      'server/discover',
      'tools/call',
      'tools/list',
    ];

    const open = methods.filter((method) =>
      isPublicMcpRequest({ jsonrpc: '2.0', method }),
    );

    expect(open).toEqual(['ping', 'resources/list', 'tools/list']);
  });

  it('does not let a tools/call through by naming it in a batch or with params', () => {
    expect(isPublicMcpRequest([{ jsonrpc: '2.0', method: 'tools/list' }])).toBe(
      false,
    );
    expect(
      isPublicMcpRequest({
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { name: 'tools/list' },
      }),
    ).toBe(false);
  });
});

describe('mcpRequestBudget', () => {
  it('keeps mixed batches, malformed messages and non-POST requests on the ordinary limit', () => {
    const init = { jsonrpc: '2.0', method: 'initialize' };
    const tool = { jsonrpc: '2.0', method: 'tools/call' };
    expect(mcpRequestBudget('POST', [init, tool], true)).toBe('standard');
    expect(mcpRequestBudget('POST', { method: 'initialize' }, true)).toBe(
      'standard',
    );
    expect(mcpRequestBudget('DELETE', init, true)).toBe('standard');
    expect(mcpRequestBudget('GET', undefined, true)).toBe('standard');
  });
});
