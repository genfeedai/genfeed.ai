import { AdCreativeMappingsService } from '@api/collections/ad-creative-mappings/services/ad-creative-mappings.service';
import { runUnderActionContract } from '@api/collections/content-runs/services/brand-remix-action-contracts.test-util';
import {
  type PausedMetaCampaignDraftInput as MetaInput,
  PausedMetaCampaignDraftService,
} from '@api/collections/content-runs/services/paused-meta-campaign-draft.service';
import {
  PausedXAdsCampaignDraftService,
  type PausedXAdsCampaignDraftInput as XInput,
} from '@api/collections/content-runs/services/paused-x-ads-campaign-draft.service';
import type {
  RunSystemWorkflowInput,
  SystemWorkflowGraphDefinition,
} from '@api/collections/workflows/system-workflow-definition';
import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import {
  type MetaAdsService,
  MetaGraphPaginationLimitError,
} from '@api/services/integrations/meta-ads/services/meta-ads.service';
import type { XAdsService } from '@api/services/integrations/x-ads/services/x-ads.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';

vi.unmock('@genfeedai/prisma');

const OWNER = { brandId: 'brand-1', organizationId: 'org-1' };
const NAME = 'Genfeed Remix run-1-2-variant-1';
const NAMES = {
  meta: { ad: `${NAME} Ad`, adSet: `${NAME} Ad Set`, campaign: NAME },
  x: { adSet: `${NAME} Line Item`, campaign: NAME },
};
const INPUT = {
  ...OWNER,
  adAccountId: 'act_123',
  config: {
    draft: { intent: { hook: 'Proof first', objective: 'An original ad.' } },
    review: { approvedPostIds: ['post-1'] },
    revision: 2,
  },
  credentialId: 'credential-1',
  linkUrl: 'https://northstar.example/product',
  runId: 'run-1',
  sourceTweetId: 'tweet-1',
  specialAdCategories: ['NONE'],
  userId: 'user-1',
  variant: { assetIds: ['media-1'], id: 'variant-1' },
} as unknown as MetaInput & XInput;

type Action = (request: {
  input: Row;
  provenance: Row;
}) => Promise<unknown> | unknown;

/** Follows the registered graph and holds every action to its contract. */
function createGraphRunner() {
  const actions = new Map<string, Action>();
  const graphs = new Map<string, SystemWorkflowGraphDefinition>();
  return {
    /** What a saved run would show of its input. */
    requests: [] as unknown[],
    registerAction: (id: string, action: Action) => actions.set(id, action),
    registerWorkflow: (graph: SystemWorkflowGraphDefinition) =>
      graphs.set(graph.canonicalId, graph),
    async runWorkflow({ canonicalId, inputValues }: RunSystemWorkflowInput) {
      this.requests.push(inputValues);
      const graph = graphs.get(canonicalId);
      if (!graph) throw new Error(`Unknown workflow ${canonicalId}`);
      const provenance = {
        executionId: 'execution-1',
        workflowId: 'workflow-1',
        workflowLabel: graph.label,
      };
      const { edges, nodes } = graph.definition;
      const outputs = new Map<string, { branch?: string; value: unknown }>();
      for (const node of nodes) {
        const incoming = edges.filter(({ target }) => target === node.id);
        const taken = incoming.filter(({ source, sourceHandle }) => {
          const output = outputs.get(source);
          return output && (!sourceHandle || sourceHandle === output.branch);
        });
        if (incoming.length > 0 && taken.length === 0) continue;
        const input: Row = Object.fromEntries(
          taken.map(({ source, targetHandle }) => [
            targetHandle ?? source,
            outputs.get(source)?.value,
          ]),
        );
        const config = (node.data as { config: Row }).config;
        if (node.type === 'condition') {
          const data = input.value as Row;
          outputs.set(node.id, {
            branch: String(data[config.customField as string] === true),
            value: { data },
          });
          continue;
        }
        const actionId = config.actionId as string;
        const action = actions.get(actionId);
        if (!action) throw new Error(`Missing action ${actionId}`);
        const actionInput = incoming.length > 0 ? input : { ...inputValues };
        outputs.set(node.id, {
          value: await runUnderActionContract(actionId, actionInput, () =>
            action({ input: actionInput, provenance }),
          ),
        });
      }
      return { provenance, result: outputs.get(graph.resultNodeId)?.value };
    },
  };
}

type Kind = 'ad' | 'adSet' | 'campaign' | 'image' | 'video';

/** An ad platform that keeps what it is given, for one token and account. */
function createAdPlatform() {
  const objects: Record<Kind, Row[]> = {
    ad: [],
    adSet: [],
    campaign: [],
    image: [],
    video: [],
  };
  const platform = {
    accounts: ['act_123'],
    calls: 0,
    failing: undefined as Error | undefined,
    objects,
    /** The status each object had when it was created. */
    bornAs: [] as unknown[],
    all: () => Object.values(objects).flat(),
  };
  const open = (credentials: unknown, account?: string) => {
    platform.calls++;
    const isKnown =
      credentials === 'token' || (credentials as Row).accessToken === 'token';
    if (!isKnown) throw new Error('Wrong token');
    if (account !== undefined && account !== 'act_123') {
      throw new Error('Wrong account');
    }
  };
  const add = (kind: Kind, row: object) => {
    const created = { id: `${kind}-${objects[kind].length + 1}`, ...row };
    objects[kind].push(created);
    platform.bornAs.push(
      (row as Row).status ?? (row as Row).entityStatus ?? 'none',
    );
    return created;
  };
  const named = (kind: Kind, name?: string) =>
    objects[kind].filter((row) => !name || row.name === name);
  const pause = async (kind: Kind, token: string, id: string) => {
    open(token);
    const row = objects[kind].find((candidate) => candidate.id === id);
    if (!row) throw new Error(`Unknown ${kind} ${id}`);
    row.status = 'PAUSED';
  };
  const accounts = async (token: unknown) => {
    open(token);
    return platform.accounts.map((id) => ({ id }));
  };

  const meta = {
    createAd: async (token: string, account: string, params: Row) => {
      open(token, account);
      if (platform.failing) throw platform.failing;
      return add('ad', { ...params, status: 'PAUSED' }).id;
    },
    createAdSet: async (token: string, account: string, params: Row) => {
      open(token, account);
      return add('adSet', { ...params, status: 'PAUSED' }).id;
    },
    createCampaign: async (token: string, account: string, params: Row) => {
      open(token, account);
      return add('campaign', params).id;
    },
    getAdAccounts: accounts,
    getAdVideoThumbnailUrl: async (token: string, id: string) => {
      open(token);
      return `https://meta.example/${id}.jpg`;
    },
    listAds: async (
      token: string,
      account: string,
      adSetId: string,
      { name }: { name?: string },
    ) => {
      open(token, account);
      return named('ad', name).filter((row) => row.adSetId === adSetId);
    },
    listAdSets: async (
      token: string,
      account: string,
      campaignId: string,
      { name }: { name?: string },
    ) => {
      open(token, account);
      return named('adSet', name).filter(
        (row) => row.campaignId === campaignId,
      );
    },
    // One page holds one video.
    listAdVideos: async (
      token: string,
      account: string,
      { allPages }: { allPages?: boolean } = {},
    ) => {
      open(token, account);
      if (platform.failing) throw platform.failing;
      return allPages ? objects.video : objects.video.slice(0, 1);
    },
    listCampaigns: async (
      token: string,
      account: string,
      { limit, name }: { limit?: number; name?: string },
    ) => {
      open(token, account);
      return named('campaign', name).slice(0, limit);
    },
    pauseAd: (token: string, id: string) => pause('ad', token, id),
    pauseAdSet: (token: string, id: string) => pause('adSet', token, id),
    pauseCampaign: (token: string, id: string) => pause('campaign', token, id),
    uploadAdImage: async (token: string, account: string, url: string) => {
      open(token, account);
      add('image', { url });
      return { hash: `hash of ${url}`, url };
    },
    uploadAdVideo: async (
      token: string,
      account: string,
      url: string,
      title: string,
    ) => {
      open(token, account);
      return { videoId: add('video', { title, url }).id };
    },
  };

  const x = {
    funding: [
      { id: 'expired', isAbleToFund: false },
      { id: 'funding-1', isAbleToFund: true },
    ],
    tweets: ['tweet-1'],
  };
  const xAds = {
    createCampaign: async (token: Row, account: string, params: Row) => {
      open(token, account);
      return add('campaign', params);
    },
    createLineItem: async (token: Row, account: string, params: Row) => {
      open(token, account);
      return add('adSet', params);
    },
    createPromotedTweet: async (token: Row, account: string, params: Row) => {
      open(token, account);
      if (platform.failing) throw platform.failing;
      return add('ad', params);
    },
    getAdAccounts: async (token: Row) => {
      if (token.accessTokenSecret !== 'secret') throw new Error('Wrong secret');
      return accounts(token);
    },
    getFundingInstruments: async (token: Row, account: string) => {
      open(token, account);
      return x.funding;
    },
    listCampaigns: async (token: Row, account: string) => {
      open(token, account);
      return objects.campaign;
    },
    listLineItems: async (token: Row, account: string, campaignId: string) => {
      open(token, account);
      return objects.adSet.filter((row) => row.campaignId === campaignId);
    },
    listPromotedTweets: async (
      token: Row,
      account: string,
      { lineItemId }: { lineItemId: string },
    ) => {
      open(token, account);
      return objects.ad.filter((row) => row.lineItemId === lineItemId);
    },
    listPublishedTweets: async (token: Row, account: string, ids: string[]) => {
      open(token, account);
      return x.tweets.filter((id) => ids.includes(id)).map((id) => ({ id }));
    },
  };
  return Object.assign(platform, { add, meta, x, xAds });
}

type Name = 'meta' | 'x';

function createWorld(
  name: Name,
  rows: { credential?: Row; ingredient?: Row; post?: Row } = {},
) {
  const tables = createInMemoryTables({});
  tables.insert('credential', {
    ...OWNER,
    accessToken: EncryptionUtil.encrypt('token'),
    accessTokenSecret: EncryptionUtil.encrypt('secret'),
    externalId: 'page-1',
    grantedScopes: ['ads_management', 'ads_read'],
    grantedScopesCapturedAt: new Date('2026-08-20T09:00:00Z'),
    id: 'credential-1',
    isConnected: true,
    platform: name === 'meta' ? 'FACEBOOK' : 'X_ADS',
    ...rows.credential,
  });
  const post = tables.insert('post', {
    ...OWNER,
    contentRunId: 'run-1',
    externalId: 'tweet-1',
    id: 'post-1',
    platform: 'twitter',
    variantId: 'variant-1',
    ...rows.post,
  });
  tables.insert('ingredient', {
    ...OWNER,
    category: IngredientCategory.IMAGE,
    cdnUrl: 'https://cdn.northstar.example/media',
    id: 'media-1',
    status: IngredientStatus.GENERATED,
    ...rows.ingredient,
  });
  const prisma = asPrismaService(createInMemoryPrisma(tables) as object);
  const platform = createAdPlatform();
  const runner = createGraphRunner();
  const workflows = runner as unknown as SystemWorkflowRunnerService;
  const mappings = new AdCreativeMappingsService(prisma, createMockLogger());
  const service =
    name === 'meta'
      ? new PausedMetaCampaignDraftService(
          prisma,
          platform.meta as unknown as MetaAdsService,
          workflows,
          mappings,
        )
      : new PausedXAdsCampaignDraftService(
          prisma,
          platform.xAds as unknown as XAdsService,
          workflows,
          mappings,
        );
  service.onModuleInit();
  return {
    mappings: () => tables.table('adCreativeMapping'),
    platform,
    post,
    prepare: (input: Partial<MetaInput & XInput> = {}) =>
      service.prepare({ ...INPUT, ...input }),
    runner,
  };
}

const VIDEO = { ingredient: { category: IngredientCategory.VIDEO } };

describe('paused ad campaign drafts', () => {
  describe.each(['meta', 'x'] as const)('on %s', (name) => {
    it('records the ad and links the post to the run', async () => {
      const { mappings, post, prepare, runner } = createWorld(name);
      const result = await prepare();

      expect(result).toMatchObject({
        adAccountId: 'act_123',
        adId: 'ad-1',
        adSetId: 'adSet-1',
        campaignId: 'campaign-1',
        credentialId: 'credential-1',
        ingredientId: 'media-1',
        postId: 'post-1',
        recipeRevision: 2,
        replayed: false,
        status: 'PAUSED',
        variantId: 'variant-1',
        workflowExecutionId: 'execution-1',
        workflowId: 'workflow-1',
      });
      expect(mappings()).toMatchObject([
        {
          ...OWNER,
          data: {
            adAccountId: 'act_123',
            externalAdId: 'ad-1',
            genfeedContentId: 'media-1',
            metadata: result,
            platform: name,
            status: 'paused',
          },
        },
      ]);
      expect(post).toMatchObject({
        sourceWorkflowId: 'workflow-1',
        sourceWorkflowName: expect.stringContaining('Paused'),
        workflowExecutionId: 'execution-1',
      });
      expect(JSON.stringify(runner.requests)).not.toMatch(/token"|secret/);
    });

    it('never creates anything that is switched on', async () => {
      const { platform, prepare } = createWorld(name);
      await prepare();
      expect(platform.bornAs).toContain('PAUSED');
      expect(platform.bornAs).not.toContain('ACTIVE');
    });

    it('finds everything again on a second run', async () => {
      const { mappings, platform, prepare } = createWorld(name);
      platform.add('campaign', { name: 'Another campaign' });
      const first = await prepare();
      const before = platform.all().length;
      await expect(prepare()).resolves.toEqual({ ...first, replayed: true });
      expect(platform.all()).toHaveLength(before);
      expect(mappings()).toHaveLength(1);
    });

    it('does not take over the campaign of another draft', async () => {
      const { platform, prepare } = createWorld(name);
      platform.add('campaign', { name: `${NAME}0` });
      platform.add('adSet', {
        campaignId: 'campaign-1',
        name: NAMES[name].adSet,
      });
      await expect(prepare()).resolves.toMatchObject({
        adSetId: 'adSet-2',
        campaignId: 'campaign-2',
        replayed: false,
      });
    });

    it('continues where a failed run stopped', async () => {
      const { mappings, platform, post, prepare } = createWorld(name);
      platform.failing = new Error('No ad today');
      await expect(prepare()).rejects.toThrow('No ad today');
      expect(mappings()).toEqual([]);
      expect(post).not.toHaveProperty('workflowExecutionId');

      platform.failing = undefined;
      await expect(prepare()).resolves.toMatchObject({
        adId: 'ad-1',
        adSetId: 'adSet-1',
        campaignId: 'campaign-1',
        replayed: true,
      });
      expect(platform.objects.campaign).toHaveLength(1);
      expect(platform.objects.adSet).toHaveLength(1);
    });

    it.each([
      [{ post: { id: 'post-2' } }, 'approved Review draft'],
      [{ post: { brandId: 'brand-2' } }, 'approved Review draft'],
      [{ post: { organizationId: 'org-2' } }, 'approved Review draft'],
      [{ post: { isDeleted: true } }, 'approved Review draft'],
      [{ post: { contentRunId: 'run-2' } }, 'approved Review draft'],
      [{ post: { variantId: 'variant-2' } }, 'approved Review draft'],
      [{ ingredient: { id: 'media-2' } }, 'media output is not ready'],
      [{ ingredient: { brandId: 'brand-2' } }, 'media output is not ready'],
      [{ ingredient: { organizationId: 'org-2' } }, 'media output is not'],
      [{ ingredient: { isDeleted: true } }, 'media output is not ready'],
      [
        { ingredient: { status: IngredientStatus.PROCESSING } },
        'media output is not ready',
      ],
      [{ credential: { id: 'credential-2' } }, 'unavailable'],
      [{ credential: { brandId: 'brand-2' } }, 'unavailable'],
      [{ credential: { organizationId: 'org-2' } }, 'unavailable'],
      [{ credential: { isDeleted: true } }, 'unavailable'],
      [{ credential: { isConnected: false } }, 'unavailable'],
      [{ credential: { platform: 'TWITTER' } }, 'unavailable'],
      [{ credential: { accessToken: null } }, 'unavailable'],
    ])('never reaches the platform with %j', async (rows, message) => {
      const { mappings, platform, prepare } = createWorld(name, rows);
      await expect(prepare()).rejects.toThrow(message);
      expect(platform.calls).toBe(0);
      expect(mappings()).toEqual([]);
    });

    it('never reaches the platform without media or an approval', async () => {
      const { platform, prepare } = createWorld(name);
      const { variant } = INPUT;
      const { review: _review, ...config } = INPUT.config;
      await expect(
        prepare({ variant: { ...variant, assetIds: [] } }),
      ).rejects.toThrow('not linked to a generated media output');
      await expect(prepare({ config })).rejects.toThrow(
        'approved Review draft',
      );
      expect(platform.calls).toBe(0);
    });

    it.each([IngredientStatus.UPLOADED, IngredientStatus.VALIDATED])(
      'takes media that is %s',
      async (status) => {
        const { prepare } = createWorld(name, { ingredient: { status } });
        await expect(prepare()).resolves.toMatchObject({ adId: 'ad-1' });
      },
    );

    it('creates nothing in an account the credential cannot use', async () => {
      const { platform, prepare } = createWorld(name);
      platform.accounts = ['act_456'];
      await expect(prepare()).rejects.toThrow('account is unavailable');
      expect(platform.all()).toEqual([]);
    });
  });

  describe('on meta', () => {
    it('creates a paused campaign, ad set and image ad', async () => {
      const { platform, prepare } = createWorld('meta');
      await prepare();
      expect(platform.objects).toMatchObject({
        ad: [
          {
            adSetId: 'adSet-1',
            creative: {
              body: 'An original ad.',
              callToAction: 'LEARN_MORE',
              imageHash: 'hash of https://cdn.northstar.example/media',
              linkUrl: 'https://northstar.example/product',
              pageId: 'page-1',
              title: 'Proof first',
            },
            name: NAMES.meta.ad,
          },
        ],
        adSet: [
          {
            billingEvent: 'IMPRESSIONS',
            campaignId: 'campaign-1',
            name: NAMES.meta.adSet,
            optimizationGoal: 'LINK_CLICKS',
            targeting: { geoLocations: { countries: ['US'] } },
          },
        ],
        campaign: [
          {
            dailyBudget: 5,
            name: NAMES.meta.campaign,
            objective: 'OUTCOME_TRAFFIC',
            specialAdCategories: [],
            status: 'PAUSED',
          },
        ],
        video: [],
      });
    });

    it('pauses what somebody switched on before a second run', async () => {
      const { platform, prepare } = createWorld('meta');
      await prepare();
      const { ad, adSet, campaign } = platform.objects;
      const switched = [...campaign, ...adSet, ...ad];
      for (const row of switched) row.status = 'ACTIVE';
      await prepare();
      expect(switched.map(({ status }) => status)).toEqual([
        'PAUSED',
        'PAUSED',
        'PAUSED',
      ]);
    });

    it.each([
      ['act_123', '123'],
      ['123', '123'],
    ])('knows account %s as %s', async (adAccountId, id) => {
      const { platform, prepare } = createWorld('meta');
      platform.accounts = ['456', id];
      await expect(prepare({ adAccountId })).resolves.toMatchObject({
        adAccountId: 'act_123',
      });
    });

    it('uploads a video once and uses its thumbnail', async () => {
      const { platform, prepare } = createWorld('meta', VIDEO);
      platform.add('video', { title: 'Another video' });
      await prepare();
      platform.objects.ad = [];
      await expect(prepare()).resolves.toMatchObject({ replayed: true });
      expect(platform.objects.image).toEqual([]);
      expect(platform.objects.video.slice(1)).toEqual([
        {
          id: 'video-2',
          title: NAMES.meta.ad,
          url: 'https://cdn.northstar.example/media',
        },
      ]);
      expect(platform.objects.ad).toMatchObject([
        {
          creative: {
            thumbnailUrl: 'https://meta.example/video-2.jpg',
            videoId: 'video-2',
          },
        },
      ]);
    });

    it('says so when only the video was there already', async () => {
      const { platform, prepare } = createWorld('meta', VIDEO);
      platform.add('video', { title: NAMES.meta.ad });
      await expect(prepare()).resolves.toMatchObject({ replayed: true });
      expect(platform.objects.video).toHaveLength(1);
    });

    it('passes on any other failure of that check', async () => {
      const { platform, prepare } = createWorld('meta', VIDEO);
      platform.failing = new Error('Meta is down');
      await expect(prepare()).rejects.toThrow('Meta is down');
    });

    it('uploads no video when it cannot check for an earlier one', async () => {
      const { platform, prepare } = createWorld('meta', VIDEO);
      platform.failing = new MetaGraphPaginationLimitError('act_123/advideos');
      await expect(prepare()).rejects.toMatchObject({
        message: expect.stringContaining('no duplicate object was created'),
        status: 409,
      });
      expect(platform.objects.video).toEqual([]);
      expect(platform.objects.ad).toEqual([]);
    });

    it('declares the special ad category a person stated', async () => {
      const { platform, prepare } = createWorld('meta');
      await expect(
        prepare({ specialAdCategories: ['HOUSING'] }),
      ).resolves.toMatchObject({ specialAdCategories: ['HOUSING'] });
      expect(platform.objects.campaign).toMatchObject([
        {
          specialAdCategories: ['HOUSING'],
          specialAdCategoryCountries: ['US'],
        },
      ]);
    });

    it('does not finish a campaign made for another category', async () => {
      const { platform, prepare } = createWorld('meta');
      platform.add('campaign', { name: NAME, specialAdCategories: [] });
      await expect(
        prepare({ specialAdCategories: ['EMPLOYMENT'] }),
      ).rejects.toThrow('with another special ad category');
      expect(platform.all()).toHaveLength(1);
    });

    it.each([
      [{ grantedScopes: ['ads_read'] }, 'ads_management'],
      [{ grantedScopesCapturedAt: null }, 'ads_management'],
      [{ externalId: null }, 'connected Page is unavailable'],
    ])('asks to reconnect with %j', async (credential, message) => {
      const { platform, prepare } = createWorld('meta', { credential });
      await expect(prepare()).rejects.toThrow(message);
      expect(platform.calls).toBe(0);
    });

    it.each([
      ['http://northstar.example', {}],
      ['https://127.0.0.1/product', {}],
      [INPUT.linkUrl, { cdnUrl: 'http://cdn.northstar.example/media' }],
      [INPUT.linkUrl, { cdnUrl: 'https://127.0.0.1/media' }],
      [INPUT.linkUrl, { cdnUrl: null }],
    ])('refuses the link %s with %j', async (linkUrl, ingredient) => {
      const { platform, prepare } = createWorld('meta', { ingredient });
      await expect(prepare({ linkUrl })).rejects.toThrow();
      expect(platform.calls).toBe(0);
    });
  });

  describe('on x', () => {
    it('creates a paused campaign and promotes the approved post', async () => {
      const { platform, prepare } = createWorld('x');
      await prepare();
      expect(platform.objects).toMatchObject({
        ad: [{ lineItemId: 'adSet-1', tweetId: 'tweet-1' }],
        adSet: [
          {
            campaignId: 'campaign-1',
            entityStatus: 'PAUSED',
            name: NAMES.x.adSet,
            objective: 'ENGAGEMENTS',
            placements: ['ALL_ON_TWITTER'],
            productType: 'PROMOTED_TWEETS',
          },
        ],
        campaign: [
          {
            entityStatus: 'PAUSED',
            fundingInstrumentId: 'funding-1',
            name: NAMES.x.campaign,
          },
        ],
      });
    });

    it.each([{ externalId: 'tweet-2' }, { platform: 'instagram' }])(
      'refuses a post with %j',
      async (post) => {
        const { platform, prepare } = createWorld('x', { post });
        await expect(prepare()).rejects.toThrow('not the supplied published X');
        expect(platform.calls).toBe(0);
      },
    );

    it('leaves other line items and promoted posts alone', async () => {
      const { platform, prepare } = createWorld('x');
      platform.add('campaign', { name: NAME });
      platform.add('adSet', { campaignId: 'campaign-1', name: 'Another' });
      platform.add('ad', { lineItemId: 'adSet-2', tweetId: 'tweet-2' });
      await expect(prepare()).resolves.toMatchObject({
        adId: 'ad-2',
        adSetId: 'adSet-2',
        campaignId: 'campaign-1',
      });
    });

    it('needs the token secret', async () => {
      const { platform, prepare } = createWorld('x', {
        credential: { accessTokenSecret: null },
      });
      await expect(prepare()).rejects.toThrow('credential is unavailable');
      expect(platform.calls).toBe(0);
    });

    it('creates nothing when no funding can pay', async () => {
      const { platform, prepare } = createWorld('x');
      platform.x.funding = [{ id: 'expired', isAbleToFund: false }];
      await expect(prepare()).rejects.toThrow('no available funding');
      expect(platform.all()).toEqual([]);
    });

    it('creates nothing for a post the account cannot promote', async () => {
      const { platform, prepare } = createWorld('x');
      platform.x.tweets = ['tweet-2'];
      await expect(prepare()).rejects.toThrow('published Tweet is unavailable');
      expect(platform.all()).toEqual([]);
    });
  });
});
