import {
  getMcpCatalogOperations,
  getToolsForSurface,
  toMcpTools,
} from '@genfeedai/actions';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { McpCardView } from '@mcp/shared/interfaces/mcp-app.interface';
import { AdsClient } from './client/ads.client';
import type { BaseApiClient } from './client/base-api-client';
import type { ClientService } from './client.service';
import { ToolRegistryService } from './tool-registry.service';

function setup(
  refreshFailed = false,
  role: 'admin' | 'user' = 'admin',
  isApprovalRequired = false,
) {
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
  const reads: string[] = [];
  const get = async (path: string) => {
    reads.push(path);
    return [{ id: 'campaign-1', name: 'Launch' }];
  };
  const http = { get, put: save, post: save };
  const base = {
    request: (_label: string, run: (client: typeof http) => Promise<unknown>) =>
      run(http),
    unwrapData: (data: unknown) => data,
    unwrapList: (data: unknown) => data,
  };
  const ads = new AdsClient(base as unknown as BaseApiClient);
  const client = {
    ads,
    listMetaCampaigns: ads.listMetaCampaigns.bind(ads),
    isApprovalRequired: async () => isApprovalRequired,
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
    role,
  );
  const call = (
    action: string,
    input: Record<string, unknown>,
    name = 'manage_ads',
  ) => registry.handleToolCall({ name, arguments: { action, input } });
  return {
    call,
    reads,
    requests,
    writes,
    approve: () => {
      approved = true;
    },
  };
}

/** The lines on the approval card the person reads before they answer. */
function approvalFacts(result: object) {
  const { genfeedCards } = (
    result as { structuredContent: { genfeedCards: McpCardView } }
  ).structuredContent;
  return genfeedCards.cards[0].facts ?? [];
}

describe('Meta MCP changes', () => {
  it('tells an assistant to ask for the goal of a new draft', () => {
    const tool = toMcpTools(getToolsForSurface('mcp')).find(
      ({ name }) => name === 'manage_ads',
    );
    const input = tool?.inputSchema.properties.input as
      | { anyOf: Record<string, unknown>[] }
      | undefined;
    const draft = input?.anyOf.find(
      ({ title }) => title === 'meta_create_draft',
    );
    expect(tool?.description).toContain('ask the user for the goal');
    expect(draft?.required).toContain('goal');
    expect(draft?.required).not.toContain('pixelId');
    expect(draft?.properties).toMatchObject({
      goal: { enum: ['SALES', 'TRAFFIC'] },
      pixelId: { type: 'string' },
    });
  });
  it('queues the entire paused campaign as one approved Library request', async () => {
    const { call, requests, writes, approve } = setup();
    const input = {
      requestId: '00000000-0000-4000-8000-000000000001',
      credentialId: 'credential',
      adAccountId: 'act_1',
      name: 'Draft',
      specialAdCategories: ['HOUSING'],
      goal: 'SALES',
      pixelId: '111',
      assetIds: ['one', 'two'],
      headline: 'Headline',
      body: 'Copy',
      linkUrl: 'https://example.com',
    };
    const pending = await call('meta_create_draft', input);
    expect(approvalFacts(pending)).toContainEqual({
      label: 'Special ad category',
      value: 'Housing',
    });
    expect(approvalFacts(pending)).toContainEqual({
      label: 'Goal',
      value: 'Sales',
    });
    expect(approvalFacts(pending)).toContainEqual({
      label: 'Pixel',
      value: '111',
    });
    expect(JSON.stringify(pending.content)).toContain(
      'Special ad category: Housing',
    );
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
      const pending = await call(action, input);
      const shown = approvalFacts(pending).map((item) => item.value);
      expect(shown).toEqual(
        expect.arrayContaining(['1', ...Object.values(changes).map(String)]),
      );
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

describe('ad reads beside the Meta changes', () => {
  it('runs a read for a read caller at once, with approvals required', async () => {
    const { call, reads, requests, writes } = setup(false, 'user', true);
    const result = await call(
      'meta_campaigns',
      { adAccountId: 'act_1' },
      'get_ads',
    );

    expect(result).not.toMatchObject({ isError: true });
    expect(JSON.stringify(result)).toContain('Launch');
    expect(reads).toEqual(['/services/meta-ads/campaigns']);
    expect(requests).toEqual([]);
    expect(writes).toEqual([]);
  });

  it.each(getMcpCatalogOperations('manage_ads').map(({ action }) => action))(
    'does not offer %s through get_ads',
    async (action) => {
      const { call, requests, writes, approve } = setup();
      approve();
      const result = await call(
        action,
        { adAccountId: 'act_1', credentialId: 'credential', status: 'PAUSED' },
        'get_ads',
      );

      expect(result).toMatchObject({ isError: true });
      expect(requests).toEqual([]);
      expect(writes).toEqual([]);
    },
  );
});
