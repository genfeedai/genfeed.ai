import { TargetExecutionState } from '@genfeedai/contracts';
import { API_KEY_SCOPE_PRESETS } from '@genfeedai/contracts/constants';
import type {
  IActivity,
  ICredential,
  IReleaseGroup,
} from '@genfeedai/contracts/interfaces';
import { ApiKey } from '@genfeedai/models/auth/api-key.model';
import { describe, expect, it } from 'vitest';
import {
  getActivityBadge,
  summarizeWorkspaceActivity,
} from '@/features/home/workspace-activity.helpers';
import {
  getCredentialBadge,
  getVerifiedMcpConnection,
  getVerifiedMcpConnections,
  summarizeCredentialHealth,
  summarizeUpcomingSchedule,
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

describe('getCredentialBadge', () => {
  it.each([
    ['disconnected', { isConnected: false }, { status: 'disconnected' }],
    [
      'high risk',
      { accountHealth: { riskLevel: 'high' }, isConnected: true },
      { status: 'needs_attention' },
    ],
    [
      'healthy',
      { accountHealth: { state: 'healthy' }, isConnected: true },
      { status: 'healthy' },
    ],
    [
      'low risk',
      { accountHealth: { riskLevel: 'low' }, isConnected: true },
      { status: 'healthy' },
    ],
    [
      'reconnect',
      {
        isConnected: true,
        accountHealth: {
          riskLevel: 'low',
          reconnect: { isAvailable: true, reason: 'partial_scopes' },
        },
      },
      { status: 'needs_attention' },
    ],
    ['unknown', { isConnected: true }, { status: 'connected' }],
  ])('maps %s credentials', (_label, credential, expected) => {
    expect(getCredentialBadge(credential as unknown as ICredential)).toEqual(
      expected,
    );
  });
});

describe('getActivityBadge', () => {
  it.each([
    ['failed', { status: 'failed' }, { status: 'failed' }],
    ['processing', { value: 'processing' }, { status: 'in_progress' }],
    ['published', { status: 'published' }, { status: 'completed' }],
    ['key-generated', { key: 'image-generated' }, { status: 'completed' }],
    ['key-failed', { key: 'video-failed' }, { status: 'failed' }],
    ['unknown', {}, { status: 'recorded' }],
  ])('maps %s activity', (_label, activity, expected) => {
    expect(getActivityBadge(activity as unknown as IActivity)).toEqual(
      expected,
    );
  });
});

describe('summarizeUpcomingSchedule', () => {
  const windowStart = new Date('2026-07-26T00:00:00.000Z');

  function releaseWith(
    targets: Array<{
      executionState?: TargetExecutionState;
      scheduledAt?: string | null;
    }>,
    scheduledAt: string | null = null,
  ): IReleaseGroup {
    return {
      id: 'release-1',
      scheduledAt,
      targets: targets.map((target, index) => ({
        executionState: TargetExecutionState.SCHEDULED,
        id: `target-${index}`,
        ...target,
      })),
    } as unknown as IReleaseGroup;
  }

  it('buckets scheduled targets into their local calendar day', () => {
    const days = summarizeUpcomingSchedule(
      [
        releaseWith([
          { scheduledAt: '2026-07-26T09:00:00.000Z' },
          { scheduledAt: '2026-07-26T18:00:00.000Z' },
          { scheduledAt: '2026-07-28T08:00:00.000Z' },
        ]),
      ],
      windowStart,
    );

    expect(days).toHaveLength(7);
    expect(days.map((day) => day.count)).toEqual([2, 0, 1, 0, 0, 0, 0]);
    expect(days[0]?.date.getTime()).toBe(windowStart.getTime());
  });

  it('counts only targets that are still scheduled', () => {
    const days = summarizeUpcomingSchedule(
      [
        releaseWith([
          {
            executionState: TargetExecutionState.PUBLISHED,
            scheduledAt: '2026-07-26T09:00:00.000Z',
          },
          {
            executionState: TargetExecutionState.FAILED,
            scheduledAt: '2026-07-26T10:00:00.000Z',
          },
          { scheduledAt: '2026-07-26T11:00:00.000Z' },
        ]),
      ],
      windowStart,
    );

    expect(days[0]?.count).toBe(1);
  });

  it('falls back to the release instant for targets without their own', () => {
    const days = summarizeUpcomingSchedule(
      [releaseWith([{}, {}], '2026-07-27T09:00:00.000Z')],
      windowStart,
    );

    expect(days.map((day) => day.count)).toEqual([0, 2, 0, 0, 0, 0, 0]);
  });

  it('ignores targets outside the window and without any instant', () => {
    const days = summarizeUpcomingSchedule(
      [
        releaseWith([
          { scheduledAt: '2026-07-25T23:59:00.000Z' },
          { scheduledAt: '2026-08-02T00:00:00.000Z' },
          {},
        ]),
      ],
      windowStart,
    );

    expect(days.every((day) => day.count === 0)).toBe(true);
  });
});

describe('summarizeCredentialHealth', () => {
  it('separates healthy, unknown, and attention states', () => {
    const credentials = [
      {
        id: 'healthy',
        isConnected: true,
        accountHealth: { riskLevel: 'low', state: 'healthy' },
      },
      {
        id: 'unknown',
        isConnected: true,
      },
      {
        id: 'blocked',
        isConnected: true,
        accountHealth: { riskLevel: 'high' },
      },
      {
        id: 'disconnected',
        isConnected: false,
      },
    ] as unknown as ICredential[];

    expect(summarizeCredentialHealth(credentials)).toEqual({
      attention: 2,
      healthy: 1,
      total: 4,
      unknown: 1,
    });
  });

  it('handles an empty credential list', () => {
    expect(summarizeCredentialHealth([])).toEqual({
      attention: 0,
      healthy: 0,
      total: 0,
      unknown: 0,
    });
  });
});

describe('summarizeWorkspaceActivity', () => {
  it('folds duplicate completed outcomes by exact tenant and entity while preserving failures and separate objects', () => {
    const event = (
      id: string,
      key: string,
      brandId = 'brand-1',
      entityId = 'post-1',
    ) =>
      ({
        id,
        key,
        brandId,
        organizationId: 'org-1',
        entityId,
        entityModel: 'post',
        value: '',
        createdAt: '2026-12-12T10:00:00Z',
      }) as IActivity;
    const result = summarizeWorkspaceActivity([
      event('publish', 'post-published'),
      event('complete', 'post-completed'),
      event('failed', 'post-failed'),
      event('other-brand', 'post-published', 'brand-2'),
      event('other-post', 'post-published', 'brand-1', 'post-2'),
    ]);
    expect(result.map((item) => item.id)).toEqual([
      'publish',
      'failed',
      'other-brand',
      'other-post',
    ]);
  });
});
