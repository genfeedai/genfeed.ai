import { API_KEY_SCOPE_PRESETS } from '@genfeedai/contracts/constants';
import { ApiKey } from '@genfeedai/models/auth/api-key.model';
import { describe, expect, it } from 'vitest';
import {
  getVerifiedMcpConnection,
  getVerifiedMcpConnections,
} from './operational-home.helpers';

const NOW = Date.parse('2026-07-26T12:00:00.000Z');

function createVerifiedKey(overrides: Partial<ApiKey> = {}): ApiKey {
  return new ApiKey({
    createdAt: '2026-07-25T12:00:00.000Z',
    id: 'key_1',
    isActive: true,
    isRevoked: false,
    label: 'Verified MCP',
    metadata: {
      connectGenfeed: {
        lastVerifiedAt: '2026-07-26T11:00:00.000Z',
        transport: 'streamable-http',
      },
    },
    organization: 'org_1',
    scopes: [...API_KEY_SCOPE_PRESETS.mcp],
    updatedAt: '2026-07-26T11:00:00.000Z',
    ...overrides,
  });
}

describe('getVerifiedMcpConnection', () => {
  it('accepts an active verified MCP key', () => {
    const result = getVerifiedMcpConnection(
      [createVerifiedKey()],
      'org_1',
      NOW,
    );

    expect(result?.apiKey.id).toBe('key_1');
    expect(result?.verifiedAt).toBe('2026-07-26T11:00:00.000Z');
  });

  it.each([
    ['inactive', { isActive: false }],
    ['revoked', { isRevoked: true }],
    ['expired', { expiresAt: '2026-07-26T10:00:00.000Z' }],
    ['wrong scope', { scopes: ['brands:read'] }],
    ['wrong organization', { organization: 'org_2' }],
    ['missing organization', { organization: undefined }],
    ['missing metadata', { metadata: {} }],
    [
      'wrong transport',
      {
        metadata: {
          connectGenfeed: {
            lastVerifiedAt: '2026-07-26T11:00:00.000Z',
            transport: 'stdio',
          },
        },
      },
    ],
    [
      'malformed timestamp',
      {
        metadata: {
          connectGenfeed: {
            lastVerifiedAt: 'not-a-date',
            transport: 'streamable-http',
          },
        },
      },
    ],
    [
      'verification older than the key',
      {
        metadata: {
          connectGenfeed: {
            lastVerifiedAt: '2026-07-24T11:00:00.000Z',
            transport: 'streamable-http',
          },
        },
      },
    ],
    [
      'future verification',
      {
        metadata: {
          connectGenfeed: {
            lastVerifiedAt: '2026-07-26T13:00:00.000Z',
            transport: 'streamable-http',
          },
        },
      },
    ],
  ])('rejects a %s key', (_label, overrides) => {
    expect(
      getVerifiedMcpConnection(
        [createVerifiedKey(overrides as Partial<ApiKey>)],
        'org_1',
        NOW,
      ),
    ).toBeNull();
  });
});

function createOAuthSessionKey(overrides: Partial<ApiKey> = {}): ApiKey {
  return new ApiKey({
    createdAt: '2026-07-26T11:58:00.000Z',
    expiresAt: '2026-08-25T11:58:00.000Z',
    id: 'oauth_key_1',
    isActive: true,
    isRevoked: false,
    label: 'MCP OAuth',
    lastUsedAt: '2026-07-26T11:59:00.000Z',
    metadata: {
      actionOrigin: 'mcp',
      clientName: 'Claude Code',
      grantId: 'grant_1',
      kind: 'mcp-oauth-session',
      resource: 'https://mcp.genfeed.ai/mcp',
    },
    organization: 'org_1',
    scopes: ['brands:read', 'posts:write'],
    updatedAt: '2026-07-26T11:59:00.000Z',
    ...overrides,
  });
}

describe('getVerifiedMcpConnection for OAuth agents', () => {
  it('accepts an OAuth session the MCP server has used', () => {
    const result = getVerifiedMcpConnection(
      [createOAuthSessionKey()],
      'org_1',
      NOW,
    );

    expect(result).toMatchObject({
      clientName: 'Claude Code',
      connectionId: 'grant_1',
      method: 'oauth',
      verifiedAt: '2026-07-26T11:59:00.000Z',
    });
    expect(result?.apiKey.id).toBe('oauth_key_1');
  });

  it.each([
    ['unused', { lastUsedAt: null }],
    ['revoked', { isRevoked: true }],
    ['expired', { expiresAt: '2026-07-26T11:59:30.000Z' }],
    ['wrong organization', { organization: 'org_2' }],
    ['malformed last use', { lastUsedAt: 'not-a-date' }],
    [
      'non-OAuth',
      {
        metadata: { kind: 'personal', resource: 'https://mcp.genfeed.ai/mcp' },
      },
    ],
    [
      'user-relabelled (no server-signed MCP origin)',
      { metadata: { kind: 'mcp-oauth-session' } },
    ],
  ])('rejects a %s session', (_label, overrides) => {
    expect(
      getVerifiedMcpConnection(
        [createOAuthSessionKey(overrides as Partial<ApiKey>)],
        'org_1',
        NOW,
      ),
    ).toBeNull();
  });

  it('lists OAuth and manually verified connections together', () => {
    const connections = getVerifiedMcpConnections(
      [
        createOAuthSessionKey({
          metadata: { actionOrigin: 'mcp', kind: 'mcp-oauth-session' },
        }),
        createVerifiedKey(),
      ],
      'org_1',
      NOW,
    );

    expect(connections.map((connection) => connection.method)).toEqual([
      'oauth',
      'manual-key',
    ]);
    expect(connections[0]?.clientName).toBeNull();
    // Without grant lineage the key id identifies the connection.
    expect(connections[0]?.connectionId).toBe('oauth_key_1');
  });
});
