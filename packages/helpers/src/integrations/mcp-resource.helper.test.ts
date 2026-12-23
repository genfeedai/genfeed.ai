import {
  buildProtectedResourceMetadataPaths,
  deriveAdminMcpResourceIdentifier,
  deriveChatGptMcpResourceIdentifier,
  deriveClaudeMcpResourceIdentifier,
  deriveMcpResourceIdentifier,
  MCP_RESOURCE_URL_ENV_KEYS,
  McpResourceConfigurationError,
  resolveMcpAccessModeForResource,
  resolveMcpResourceIdentifier,
} from './mcp-resource.helper';

describe('deriveClaudeMcpResourceIdentifier', () => {
  it.each([
    ['https://custom.example', 'https://custom.example/mcp/claude'],
    ['https://custom.example/', 'https://custom.example/mcp/claude'],
    ['https://custom.example/mcp/', 'https://custom.example/mcp/claude'],
    ['https://custom.example/mcp/claude/', 'https://custom.example/mcp/claude'],
    ['https://custom.example/MCP/Claude/', 'https://custom.example/mcp/claude'],
    [
      'https://custom.example/?toolsets=generation#setup',
      'https://custom.example/mcp/claude',
    ],
    [
      'https://custom.example/mcp/claude?toolsets=generation#setup',
      'https://custom.example/mcp/claude',
    ],
    [
      'https://custom.example/genfeed',
      'https://custom.example/genfeed/mcp/claude',
    ],
    [
      'https://custom.example/genfeed/mcp/',
      'https://custom.example/genfeed/mcp/claude',
    ],
  ])('resolves %s through the standard MCP resource', (endpoint, expected) => {
    expect(deriveClaudeMcpResourceIdentifier(endpoint)).toBe(expected);
  });

  it('preserves protocol validation for the Claude resource', () => {
    expect(() => deriveClaudeMcpResourceIdentifier('file:///tmp/mcp')).toThrow(
      McpResourceConfigurationError,
    );
  });
});

describe('deriveAdminMcpResourceIdentifier', () => {
  it.each([
    ['https://custom.example', 'https://custom.example/mcp/admin'],
    ['https://custom.example/mcp/', 'https://custom.example/mcp/admin'],
    ['https://custom.example/mcp/claude', 'https://custom.example/mcp/admin'],
    ['https://custom.example/mcp/admin/', 'https://custom.example/mcp/admin'],
    [
      'https://custom.example/genfeed/mcp?profile=full',
      'https://custom.example/genfeed/mcp/admin',
    ],
  ])('resolves %s through the standard MCP resource', (endpoint, expected) => {
    expect(deriveAdminMcpResourceIdentifier(endpoint)).toBe(expected);
  });
});

describe('deriveChatGptMcpResourceIdentifier', () => {
  it.each([
    ['https://custom.example', 'https://custom.example/mcp/chatgpt'],
    [
      'https://custom.example/mcp/chatgpt/',
      'https://custom.example/mcp/chatgpt',
    ],
    ['https://custom.example/mcp/claude', 'https://custom.example/mcp/chatgpt'],
  ])('resolves %s through the standard MCP resource', (endpoint, expected) => {
    expect(deriveChatGptMcpResourceIdentifier(endpoint)).toBe(expected);
  });
});

describe('resolveMcpAccessModeForResource', () => {
  it.each([
    ['https://mcp.genfeed.ai/mcp', 'standard'],
    ['https://mcp.genfeed.ai/mcp/claude', 'claude'],
    // The standard grant: only the tool list differs there.
    ['https://mcp.genfeed.ai/mcp/chatgpt', 'standard'],
    ['https://mcp.genfeed.ai/mcp/admin', 'admin'],
    ['not a url', 'claude'],
  ])('maps %s to %s', (resource, mode) => {
    expect(resolveMcpAccessModeForResource(resource)).toBe(mode);
  });
});

describe('deriveMcpResourceIdentifier', () => {
  it.each([
    'https://mcp.genfeed.ai',
    'https://mcp.genfeed.ai/',
    'https://mcp.genfeed.ai/mcp',
    'https://mcp.genfeed.ai/mcp/',
    'https://mcp.genfeed.ai/mcp//',
  ])('normalizes %s to a single identifier', (spelling) => {
    expect(deriveMcpResourceIdentifier(spelling)).toBe(
      'https://mcp.genfeed.ai/mcp',
    );
  });

  it('keeps a path prefix in front of /mcp', () => {
    expect(deriveMcpResourceIdentifier('http://localhost:3010/genfeed')).toBe(
      'http://localhost:3010/genfeed/mcp',
    );
    expect(
      deriveMcpResourceIdentifier('http://localhost:3010/genfeed/mcp/'),
    ).toBe('http://localhost:3010/genfeed/mcp');
  });

  it('rejects non-http protocols', () => {
    expect(() => deriveMcpResourceIdentifier('ftp://mcp.genfeed.ai')).toThrow(
      McpResourceConfigurationError,
    );
  });

  it('rejects relative and malformed values naming the source key', () => {
    expect(() =>
      deriveMcpResourceIdentifier(
        'mcp.genfeed.ai/mcp',
        'GENFEEDAI_MCP_PUBLIC_URL',
      ),
    ).toThrow(/GENFEEDAI_MCP_PUBLIC_URL/);
  });

  it('rejects query strings and fragments', () => {
    expect(() =>
      deriveMcpResourceIdentifier(
        'https://mcp.genfeed.ai/mcp?toolsets=content',
      ),
    ).toThrow(McpResourceConfigurationError);
    expect(() =>
      deriveMcpResourceIdentifier('https://mcp.genfeed.ai/mcp#x'),
    ).toThrow(McpResourceConfigurationError);
  });
});

describe('resolveMcpResourceIdentifier', () => {
  it('reads the shared key order and reports the winning key', () => {
    expect(MCP_RESOURCE_URL_ENV_KEYS).toEqual([
      'GENFEEDAI_MCP_PUBLIC_URL',
      'GENFEEDAI_MICROSERVICES_MCP_URL',
    ]);

    const env: Record<string, string | undefined> = {
      GENFEEDAI_MCP_PUBLIC_URL: 'https://mcp.genfeed.ai',
      GENFEEDAI_MICROSERVICES_MCP_URL: 'http://mcp:3014',
    };
    expect(
      resolveMcpResourceIdentifier((key) => env[key], 'http://localhost:3014'),
    ).toEqual({
      identifier: 'https://mcp.genfeed.ai/mcp',
      sourceKey: 'GENFEEDAI_MCP_PUBLIC_URL',
    });
  });

  it('falls through blank values to the next key and then the fallback', () => {
    const env: Record<string, string | undefined> = {
      GENFEEDAI_MCP_PUBLIC_URL: '  ',
      GENFEEDAI_MICROSERVICES_MCP_URL: 'http://mcp:3014/',
    };
    expect(
      resolveMcpResourceIdentifier((key) => env[key], 'http://localhost:3014'),
    ).toEqual({
      identifier: 'http://mcp:3014/mcp',
      sourceKey: 'GENFEEDAI_MICROSERVICES_MCP_URL',
    });
    expect(
      resolveMcpResourceIdentifier(() => undefined, 'http://localhost:3014'),
    ).toEqual({
      identifier: 'http://localhost:3014/mcp',
      sourceKey: null,
    });
  });

  it('fails loudly on a configured but invalid value', () => {
    expect(() =>
      resolveMcpResourceIdentifier(
        (key) => (key === 'GENFEEDAI_MCP_PUBLIC_URL' ? 'nope' : undefined),
        'http://localhost:3014',
      ),
    ).toThrow(/GENFEEDAI_MCP_PUBLIC_URL/);
  });
});

describe('buildProtectedResourceMetadataPaths', () => {
  it('serves the bare and the path-suffixed well-known locations', () => {
    expect(
      buildProtectedResourceMetadataPaths('https://mcp.genfeed.ai/mcp'),
    ).toEqual([
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-protected-resource/mcp',
    ]);
  });

  it('serves only the bare location for a root resource', () => {
    expect(
      buildProtectedResourceMetadataPaths('https://mcp.genfeed.ai/'),
    ).toEqual(['/.well-known/oauth-protected-resource']);
  });
});
