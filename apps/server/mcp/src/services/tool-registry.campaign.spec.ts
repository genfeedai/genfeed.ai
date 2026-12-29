import {
  ContentCampaignStatus,
  MCP_CONFIRMATION_PROOF_HEADER,
} from '@genfeedai/contracts';
import { ApiRefusal, createApi } from '@mcp/services/tool-registry.api.testing';
import { withMergedToolCalls } from '@mcp/services/tool-registry.endpoints.testing';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';

/** The parts of the API a campaign goes through, with what they stored. */
function connect() {
  const campaigns: Array<{ attributes: object; id: string }> = [];
  const releases: object[] = [];
  const followUps = [
    { id: 'follow-1', reviewFingerprint: 'reviewed-1', status: 'draft' },
  ];

  const api = createApi({
    'GET /post-follow-ups': () => ({ data: followUps }),
    'POST /campaigns': ({ body }) => {
      const { idempotencyKey: _key, ...context } = body as Record<
        string,
        unknown
      >;
      const campaign = {
        attributes: {
          ...context,
          createdAt: '2026-10-01T00:00:00.000Z',
          isDeleted: false,
          organizationId: 'org-1',
          status: ContentCampaignStatus.DRAFT,
          updatedAt: '2026-10-01T00:00:00.000Z',
          userId: 'user-1',
        },
        id: `campaign-${campaigns.length + 1}`,
      };
      campaigns.push(campaign);
      return { data: campaign };
    },
    'POST /post-follow-ups/follow-1/approve': ({ body }) => {
      const [followUp] = followUps;
      const { reviewFingerprint } = body as { reviewFingerprint: string };
      if (reviewFingerprint !== followUp.reviewFingerprint) {
        throw new ApiRefusal(409, 'The follow-up changed after the review');
      }
      followUp.status = 'scheduled';
      return { data: followUp };
    },
    'POST /post-groups': ({ body }) => {
      releases.push(body as object);
      return {
        data: {
          attributes: body,
          id: `release-${releases.length}`,
          type: 'release-group',
        },
      };
    },
    'POST /post-groups/validate': () => ({ error: null }),
  });
  const registry = withMergedToolCalls(
    new ToolRegistryService(api.client, api.logger, 'user'),
  );
  return {
    ...api,
    call: (name: string, args: Record<string, unknown>) =>
      registry.handleToolCall({ arguments: args, name }),
    campaigns,
    followUps,
    registry,
    releases,
  };
}

const RELEASE = {
  baseContent: 'Live launch',
  brandId: 'brand-1',
  campaignId: 'campaign-1',
  scheduledDate: '2026-10-27T14:30:00+01:00',
  status: 'scheduled',
  targets: [{ credentialId: 'credential-1', platform: 'twitter' }],
  timezone: 'Europe/Malta',
  title: 'Launch',
};

describe('native campaign registry journey', () => {
  it('lists the campaign and publishing tools in the default connection', () => {
    expect(
      connect()
        .registry.getTools()
        .map((tool) => tool.name),
    ).toEqual(
      expect.arrayContaining([
        'save_post',
        'check_channel',
        'schedule_release',
      ]),
    );
  });

  describe('follow-ups', () => {
    const approval = {
      followUpId: 'follow-1',
      operation: 'approve',
      reviewFingerprint: 'reviewed-1',
    };
    const followUp = (
      { call }: ReturnType<typeof connect>,
      input: Record<string, unknown>,
    ) => call('schedule_release', { action: 'follow_up', input });

    it('lists the follow-ups of the brand', async () => {
      const world = connect();

      await expect(
        followUp(world, { brandId: 'brand-1', operation: 'list' }),
      ).resolves.toMatchObject({
        structuredContent: {
          data: [{ id: 'follow-1', reviewFingerprint: 'reviewed-1' }],
        },
      });

      expect(world.requests).toMatchObject([
        { params: { brandId: 'brand-1' }, route: 'GET /post-follow-ups' },
      ]);
    });

    it('schedules the reviewed follow-up only once the person confirmed', async () => {
      const world = connect();

      await expect(followUp(world, approval)).resolves.toMatchObject({
        structuredContent: { code: 'confirmation_required' },
      });
      expect(world.followUps[0].status).toBe('draft');

      await expect(
        followUp(world, { ...approval, confirmed: true }),
      ).resolves.toMatchObject({
        structuredContent: { data: { id: 'follow-1', status: 'scheduled' } },
      });
      expect(world.followUps[0].status).toBe('scheduled');
    });

    it('does not schedule a follow-up that changed after the review', async () => {
      const world = connect();

      const result = await followUp(world, {
        ...approval,
        confirmed: true,
        reviewFingerprint: 'reviewed-0',
      });

      expect(result).toMatchObject({ isError: true });
      expect(JSON.stringify(result)).toContain('changed after the review');
      expect(world.followUps[0].status).toBe('draft');
    });
  });

  describe('campaigns', () => {
    it('saves a campaign and its context without publishing anything', async () => {
      const { call, campaigns, requests } = connect();
      const input = {
        assetIds: ['asset-1'],
        audience: 'Small teams',
        brandId: 'brand-1',
        idempotencyKey: 'launch-1',
        name: 'Launch',
        tone: 'Candid',
      };

      await expect(
        call('manage_campaign', { action: 'create', input }),
      ).resolves.toMatchObject({
        structuredContent: {
          data: {
            assetIds: ['asset-1'],
            brandId: 'brand-1',
            id: 'campaign-1',
          },
        },
      });

      expect(campaigns).toMatchObject([
        { attributes: { audience: 'Small teams', tone: 'Candid' } },
      ]);
      expect(requests).toMatchObject([
        { body: input, route: 'POST /campaigns' },
      ]);
    });

    it.each([
      [
        'publish',
        {
          action: 'publish',
          input: { brandId: 'brand-1', campaignId: 'campaign-1' },
        },
      ],
      [
        'create without a brand',
        {
          action: 'create',
          input: { idempotencyKey: 'launch-1', name: 'Launch' },
        },
      ],
      [
        'change the status of',
        {
          action: 'update',
          input: {
            brandId: 'brand-1',
            campaignId: 'campaign-1',
            status: 'active',
          },
        },
      ],
    ])('cannot %s a campaign', async (_name, args) => {
      const { call, requests } = connect();

      await expect(call('manage_campaign', args)).resolves.toMatchObject({
        isError: true,
      });

      expect(requests).toEqual([]);
    });
  });

  describe('releases', () => {
    const args = { idempotencyKey: 'launch-release-1', release: RELEASE };

    it('asks for a confirmation and schedules nothing', async () => {
      const { call, releases } = connect();

      await expect(
        call('create_scheduled_release', args),
      ).resolves.toMatchObject({
        structuredContent: { code: 'confirmation_required' },
      });

      expect(releases).toEqual([]);
    });

    it('schedules the confirmed release in its campaign, once per key', async () => {
      const { call, releases, requests } = connect();

      await expect(
        call('create_scheduled_release', { ...args, confirmed: true }),
      ).resolves.toMatchObject({
        structuredContent: {
          data: { campaignId: 'campaign-1', id: 'release-1' },
        },
      });

      expect(releases).toEqual([RELEASE]);
      const sent = requests.find(({ route }) => route === 'POST /post-groups');
      expect(sent?.headers.get('idempotency-key')).toBe('launch-release-1');
      // The API schedules only what carries the proof of a confirmation.
      expect(sent?.headers.has(MCP_CONFIRMATION_PROOF_HEADER)).toBe(true);
    });
  });
});
