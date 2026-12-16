import { createMockLogger } from '@libs/logger/logger.mock';
import { AdsClient } from './client/ads.client';
import type { BaseApiClient } from './client/base-api-client';
import type { ClientService } from './client.service';
import { ToolRegistryService } from './tool-registry.service';

function setup(refreshFailed = false) {
  const writes: unknown[] = [];
  const requests: unknown[] = [];
  let approved = false;
  const save = async (path: string, body: unknown) => {
    writes.push({ path, body });
    if (path.endsWith('/library-drafts'))
      return {
        outcome: 'partial',
        campaignId: '1',
        adSetId: '2',
        adIds: ['3'],
        adsManagerUrl: 'https://example.com/review',
      };
    const { adAccountId, credentialId, ...applied } = body as Record<
      string,
      unknown
    >;
    return {
      id: '1',
      applied,
      record: refreshFailed ? null : { id: '1', ...applied },
    };
  };
  const http = { put: save, post: save };
  const base = {
    request: (_label: string, run: (client: typeof http) => Promise<unknown>) =>
      run(http),
    unwrapData: (data: unknown) => data,
  };
  const client = {
    ads: new AdsClient(base as unknown as BaseApiClient),
    isApprovalRequired: async () => false,
    createApproval: async (toolName: string, args: Record<string, unknown>) => {
      requests.push({ toolName, args });
      return {
        id: 'approval',
        arguments: args,
        toolName,
        status: approved ? 'APPROVED' : 'PENDING',
      };
    },
    claimApprovalExecution: async () => true,
    runYoutubeApproved: async (_id: string, work: () => Promise<unknown>) =>
      work(),
    attachApprovalResult: async () => ({ id: 'approval' }),
    evaluateMcpToolResult: async () => ({ outcome: 'allowed' }),
  };
  const registry = new ToolRegistryService(
    client as unknown as ClientService,
    createMockLogger(),
    'admin',
  );
  const call = (action: string, input: Record<string, unknown>) =>
    registry.handleToolCall({ name: 'get_ads', arguments: { action, input } });
  return {
    call,
    requests,
    writes,
    approve: () => {
      approved = true;
    },
  };
}

describe('Meta MCP changes', () => {
  it('queues the entire paused campaign as one approved Library request', async () => {
    const { call, requests, writes, approve } = setup();
    const input = {
      requestId: '00000000-0000-4000-8000-000000000001',
      credentialId: 'credential',
      adAccountId: 'act_1',
      name: 'Draft',
      assetIds: ['one', 'two'],
      headline: 'Headline',
      body: 'Copy',
      linkUrl: 'https://example.com',
    };
    await call('meta_create_draft', input);
    expect(requests).toEqual([
      { toolName: 'create_ads_meta_draft', args: input },
    ]);
    expect(writes).toEqual([]);
    approve();
    const result = await call('meta_create_draft', input);
    expect(result).toMatchObject({
      structuredContent: {
        data: {
          outcome: 'partial',
          campaignId: '1',
          adSetId: '2',
          adIds: ['3'],
          adsManagerUrl: 'https://example.com/review',
        },
      },
    });
    expect(writes).toEqual([{ path: '/ads/meta/library-drafts', body: input }]);
  });
  it.each([
    ['campaign', 'campaignId', 'campaigns', { dailyBudget: 1.25 }],
    [
      'adset',
      'adSetId',
      'adsets',
      { lifetimeBudget: 2, endTime: '2027-01-01' },
    ],
    ['ad', 'adId', 'ads', { status: 'PAUSED' }],
  ] as const)(
    'queues the exact %s change even when credit approvals are waived',
    async (entity, id, collection, changes) => {
      const { call, requests, writes, approve } = setup();
      const body = {
        credentialId: 'credential',
        adAccountId: 'act_1',
        ...changes,
      };
      const input = { ...body, [id]: '1' };
      const action = `meta_update_${entity}`;
      await call(action, input);
      expect(requests).toEqual([
        { toolName: `update_ads_${entity}`, args: input },
      ]);
      expect(writes).toEqual([]);
      approve();
      const result = await call(action, input);
      expect(writes).toEqual([{ path: `/ads/meta/${collection}/1`, body }]);
      expect(result).toMatchObject({
        structuredContent: {
          data: { id: '1', applied: changes, record: { id: '1', ...changes } },
        },
      });
    },
  );
  it.each([
    ['campaign', 'campaignId'],
    ['adset', 'adSetId'],
    ['ad', 'adId'],
  ])(
    'reports %s saved and warns against retrying a failed refresh',
    async (entity, key) => {
      const { call, approve, writes } = setup(true);
      approve();
      const body = {
        credentialId: 'credential',
        adAccountId: 'act_1',
        name: 'Renamed',
        status: 'PAUSED',
      };
      const result = await call(`meta_update_${entity}`, {
        ...body,
        [key]: '1',
      });
      expect(result).toMatchObject({
        structuredContent: {
          data: {
            id: '1',
            applied: { name: 'Renamed', status: 'PAUSED' },
            record: null,
          },
        },
        content: [
          {
            type: 'text',
            text: expect.stringContaining(
              'Saved. The refreshed values could not be loaded. Do not send this change again.',
            ),
          },
        ],
      });
      expect(writes).toMatchObject([{ body }]);
    },
  );
  it('never sends an activation request to the API even if approval was recorded', async () => {
    const { call, writes, approve } = setup();
    approve();
    const result = await call('meta_update_ad', {
      adId: '1',
      adAccountId: 'act_1',
      credentialId: 'credential',
      status: 'ACTIVE',
    });
    expect(result).toMatchObject({ isError: true });
    expect(writes).toEqual([]);
  });
});
