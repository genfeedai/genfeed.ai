import { PostGroupBatchService } from '@api/collections/post-groups/services/post-group-batch.service';
import { reportScheduleRefusals } from '@api/collections/posts/services/post-schedule-refusal.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { CredentialPlatform } from '@genfeedai/contracts';
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

interface Release {
  title: string;
  brandId?: string;
  baseContent?: string;
  media?: { assetId: string; order?: number }[];
  targets?: Record<string, unknown>[];
  scheduledDate?: string;
}

const ONE_CHANNEL = [{ credentialId: 'cred-1', platform: 'twitter' }];

function build(
  overrides: {
    create?: (input: Record<string, unknown>) => Promise<{ id: string }>;
    parse?: (release: unknown) => never | { targets: never[] };
    credentials?: Record<string, unknown>[];
    ingredients?: Record<string, unknown>[];
    brands?: Record<string, unknown>[];
    outsideCampaignIds?: string[];
    /** Set when cloud media is private: signed URLs by brand, then asset. */
    signedUrls?: Record<string, Record<string, string>>;
  } = {},
) {
  const createdKeys: unknown[] = [];
  const prisma = {
    brand: { findMany: async () => overrides.brands ?? [] },
    credential: { findMany: async () => overrides.credentials ?? [] },
    ingredient: { findMany: async () => overrides.ingredients ?? [] },
  };
  const logger = { error: () => undefined };
  const contractService = {
    parseCreateInput: (release: unknown) => {
      if (overrides.parse) return overrides.parse(release);
      return { targets: [] };
    },
    resolveCreateStatus: () => 'draft',
  };
  const postGroupsService = {
    create: async (
      _organizationId: string,
      _userId: string,
      input: Record<string, unknown>,
    ) => {
      createdKeys.push(input.idempotencyKey);
      return overrides.create
        ? overrides.create(input)
        : { id: `release-${String(input.idempotencyKey)}` };
    },
  };
  const service = new PostGroupBatchService(
    prisma as never,
    logger as never,
    contractService as never,
    {
      assertCampaignScope: async (
        _tx: unknown,
        _organizationId: string,
        campaignId: string,
      ) => {
        if (overrides.outsideCampaignIds?.includes(campaignId)) {
          throw new NotFoundException('Campaign', campaignId);
        }
      },
      resolveBrandId: async () => 'brand-1',
      resolveCredentials: async () => [],
      resolveTargetCategory: async () => 'TEXT',
    } as never,
    { resolveForCredentials: async () => new Map() } as never,
    postGroupsService as never,
    {
      isEnabled: overrides.signedUrls !== undefined,
      projectIngredients: async (
        scope: { brandId?: string; organizationId: string; userId: string },
        ids: readonly string[],
      ) =>
        scope.organizationId === 'org-1' && scope.userId === 'user-1'
          ? ids.flatMap((ingredientId) => {
              const url =
                overrides.signedUrls?.[scope.brandId ?? '']?.[ingredientId];
              return url ? [{ grant: { url }, ingredientId }] : [];
            })
          : [],
    } as never,
  );
  return { createdKeys, service };
}

describe('PostGroupBatchService.assertBatchShape', () => {
  it.each([
    ['a missing list', undefined],
    ['an empty list', []],
    ['more than 50 releases', Array.from({ length: 51 }, () => ({}))],
  ])('refuses %s', (_label, releases) => {
    const { service } = build();
    expect(() => service.assertBatchShape(releases)).toThrow(
      BadRequestException,
    );
  });

  it('accepts 1 to 50 releases', () => {
    const { service } = build();
    expect(() =>
      service.assertBatchShape(Array.from({ length: 50 }, () => ({}))),
    ).not.toThrow();
  });
});

describe('PostGroupBatchService.validateRelease (#11425)', () => {
  const parse = (release: unknown) => ({ ...(release as object), targets: [] });
  const release = { media: [{ assetId: 'image-1' }], title: 'Launch' };

  it('is null for a release that can be created', async () => {
    const { service } = build({
      ingredients: [{ category: 'IMAGE', id: 'image-1' }],
      parse,
    });

    expect(await service.validateRelease('org-1', release)).toBeNull();
  });

  it('refuses media the organization does not have', async () => {
    const { service } = build({ ingredients: [], parse });

    expect(await service.validateRelease('org-1', release)).toContain(
      'Media image-1 not found',
    );
  });
});

describe('PostGroupBatchService.validate', () => {
  it('names each release the single-release rules refuse, by position', async () => {
    const { service } = build({
      parse: (release) => {
        if ((release as Release).title === 'bad') {
          throw new BadRequestException('title is too long for twitter');
        }
        return { targets: [] };
      },
    });

    const errors = await service.validate('org-1', [
      { targets: ONE_CHANNEL, title: 'ok' },
      { targets: ONE_CHANNEL, title: 'bad' },
      { targets: ONE_CHANNEL, title: 'ok too' },
    ]);

    expect(errors).toEqual([
      { index: 1, message: 'title is too long for twitter' },
    ]);
  });

  it('names a release whose campaign is outside its brand, before approval', async () => {
    const { service } = build({
      outsideCampaignIds: ['campaign-other-brand'],
      parse: (release) =>
        ({
          campaignId: (release as { campaignId?: string }).campaignId,
          targets: [],
        }) as never,
    });

    const errors = await service.validate('org-1', [
      { campaignId: 'campaign-own-brand', targets: ONE_CHANNEL, title: 'ok' },
      {
        campaignId: 'campaign-other-brand',
        targets: ONE_CHANNEL,
        title: 'wrong campaign',
      },
      { targets: ONE_CHANNEL, title: 'no campaign' },
    ]);

    expect(errors).toHaveLength(1);
    expect(errors[0]?.index).toBe(1);
  });

  it('names a release with one link in two replies, before approval', async () => {
    const { service } = build({
      parse: () =>
        ({
          attachments: [{ body: 'Make yours: genfeed.ai', kind: 'thread' }],
          targets: [
            {
              ...ONE_CHANNEL[0],
              attachments: [{ body: 'https://genfeed.ai', kind: 'comment' }],
            },
          ],
        }) as never,
    });

    const errors = await service.validate('org-1', [
      { targets: ONE_CHANNEL, title: 'twice' },
    ]);

    expect(errors).toEqual([
      {
        index: 0,
        message: expect.stringContaining('carry the same link'),
      },
    ]);
  });

  it('reports nothing for a batch the rules accept', async () => {
    const { service } = build();

    expect(
      await service.validate('org-1', [
        { targets: ONE_CHANNEL, title: 'a' },
        { targets: ONE_CHANNEL, title: 'b' },
      ]),
    ).toEqual([]);
  });

  it('never leaks the text of an unexpected failure', async () => {
    const { service } = build({
      parse: () => {
        throw new Error('connection string postgres://secret');
      },
    });

    const errors = await service.validate('org-1', [
      { targets: ONE_CHANNEL, title: 'a' },
    ]);

    expect(errors).toEqual([
      { index: 0, message: 'This release could not be scheduled.' },
    ]);
  });
});

describe('PostGroupBatchService.assertBrandAccess', () => {
  const limited = ['brand-a'];

  it.each([
    ['a release naming another brand', [{ brandId: 'brand-b' }], []],
    [
      'a channel account of another brand',
      [{ targets: ONE_CHANNEL }],
      [{ brandId: 'brand-b', id: 'cred-1' }],
    ],
    [
      'a channel account with no brand',
      [{ targets: ONE_CHANNEL }],
      [{ brandId: null, id: 'cred-1' }],
    ],
  ])(
    'hides %s from a key limited to brand-a',
    async (_name, releases, credentials) => {
      const { service } = build({ credentials });

      await expect(
        service.assertBrandAccess('org-1', releases, limited),
      ).rejects.toThrow(NotFoundException);
    },
  );

  it('hides media of another brand from a key limited to brand-a', async () => {
    const { service } = build({ ingredients: [{ brandId: 'brand-b' }] });

    await expect(
      service.assertBrandAccess(
        'org-1',
        [{ media: [{ assetId: 'asset-1' }] }],
        limited,
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it('lets a key limited to brand-a use its own brand and accounts', async () => {
    const { service } = build({
      credentials: [{ brandId: 'brand-a', id: 'cred-1' }],
    });

    await expect(
      service.assertBrandAccess(
        'org-1',
        [{ brandId: 'brand-a', targets: ONE_CHANNEL }],
        limited,
      ),
    ).resolves.toBeUndefined();
  });

  it('checks nothing for a key with no brand limit', async () => {
    const { service } = build({
      credentials: [{ brandId: 'brand-z', id: 'cred-1' }],
    });

    await expect(
      service.assertBrandAccess(
        'org-1',
        [{ brandId: 'brand-b', targets: ONE_CHANNEL }],
        undefined,
      ),
    ).resolves.toBeUndefined();
  });
});

describe('what a reviewer cannot see is refused', () => {
  const refused = [
    ['two channel targets', { targets: [ONE_CHANNEL[0], ONE_CHANNEL[0]] }],
    ['no channel target', { targets: [] }],
    [
      'recurrence',
      { recurrence: { frequency: 'daily' }, targets: ONE_CHANNEL },
    ],
    ['attachments', { attachments: [{ url: 'x' }], targets: ONE_CHANNEL }],
    [
      'target settings',
      { targets: [{ ...ONE_CHANNEL[0], settings: { privacy: 'public' } }] },
    ],
  ] as const;

  it.each(refused)(
    'validate names a release with %s',
    async (_name, release) => {
      const { service } = build();

      const errors = await service.validate('org-1', [
        { title: 'a', ...release },
      ]);

      expect(errors).toHaveLength(1);
      expect(errors[0]?.index).toBe(0);
    },
  );

  it.each(refused)(
    'create schedules nothing for a release with %s',
    async (_name, release) => {
      const { createdKeys, service } = build();

      const result = await service.create(
        'org-1',
        'user-1',
        [{ title: 'a', ...release }],
        {
          keyBase: 'k',
        },
      );

      expect(createdKeys).toEqual([]);
      expect(result.created).toEqual([]);
      expect(result.errors).toHaveLength(1);
    },
  );

  it('names the fields the review does not show', async () => {
    const { service } = build();

    const errors = await service.validate('org-1', [
      {
        attachments: [{ url: 'x' }],
        recurrence: { frequency: 'daily' },
        targets: ONE_CHANNEL,
      },
    ]);

    expect(errors[0]?.message).toContain('recurrence, attachments');
  });
});

describe('PostGroupBatchService.create waiting for approval', () => {
  it('names a scheduled release whose time passed while it waited', async () => {
    const { createdKeys, service } = build({
      parse: () =>
        ({
          scheduledDate: '2020-01-01T00:00:00.000Z',
          targets: [],
        }) as never,
    });
    const scheduling = service as unknown as {
      contractService: { resolveCreateStatus: () => string };
    };
    scheduling.contractService.resolveCreateStatus = () => 'scheduled';

    const result = await service.create(
      'org-1',
      'user-1',
      [{ targets: ONE_CHANNEL, title: 'late' }],
      { keyBase: 'k' },
    );

    expect(createdKeys).toEqual([]);
    expect(result.errors).toEqual([
      { index: 0, message: 'The scheduled time has passed.' },
    ]);
  });
});

describe('PostGroupBatchService.create', () => {
  it('creates every release under a per-position idempotency key', async () => {
    const { createdKeys, service } = build();

    const result = await service.create(
      'org-1',
      'user-1',
      [
        { targets: ONE_CHANNEL, title: 'a' },
        { targets: ONE_CHANNEL, title: 'b' },
      ],
      { keyBase: 'approval-1' },
    );

    expect(createdKeys).toEqual(['approval-1:0', 'approval-1:1']);
    expect(result).toEqual({
      created: [
        { index: 0, releaseId: 'release-approval-1:0' },
        { index: 1, releaseId: 'release-approval-1:1' },
      ],
      errors: [],
    });
  });

  it('creates only the kept positions and keeps going past a failure', async () => {
    const { service } = build({
      create: async (input) => {
        if (input.idempotencyKey === 'approval-1:2') {
          throw new BadRequestException('The scheduled time has passed.');
        }
        return { id: `rel-${String(input.idempotencyKey)}` };
      },
    });

    const result = await service.create(
      'org-1',
      'user-1',
      [
        { targets: ONE_CHANNEL, title: 'a' },
        { targets: ONE_CHANNEL, title: 'b' },
        { targets: ONE_CHANNEL, title: 'c' },
        { targets: ONE_CHANNEL, title: 'd' },
      ],
      { indexes: [0, 2, 3], keyBase: 'approval-1' },
    );

    expect(result.created).toEqual([
      { index: 0, releaseId: 'rel-approval-1:0' },
      { index: 3, releaseId: 'rel-approval-1:3' },
    ]);
    expect(result.errors).toEqual([
      { index: 2, message: 'The scheduled time has passed.' },
    ]);
  });

  it('maps a partial approval back to each original batch index by account', async () => {
    const { service } = build({
      create: async () => {
        reportScheduleRefusals(
          [
            {
              targetId: 'held',
              error: new BadRequestException('The video is too long.'),
            },
          ],
          {
            release: {
              id: 'release-1',
              targets: [
                {
                  id: 'held',
                  platform: CredentialPlatform.LINKEDIN,
                  credentialId: 'cred-2',
                },
                {
                  id: 'approved',
                  platform: CredentialPlatform.TWITTER,
                  credentialId: 'cred-1',
                },
              ],
            },
            linkScope: { brandSlug: 'main', organizationSlug: 'acme' },
            mode: 'scheduled',
            approvedIds: ['approved'],
          },
        );
        throw new Error('Expected refusal');
      },
    });
    const result = await service.create(
      'org-1',
      'user-1',
      [
        {
          title: 'Launch',
          targets: [{ credentialId: 'cred-1', platform: 'twitter' }],
        },
        {
          title: 'Launch',
          targets: [{ credentialId: 'cred-2', platform: 'linkedin' }],
        },
      ],
      { keyBase: 'approval-1' },
    );
    expect(result.created).toEqual([{ index: 0, releaseId: 'release-1' }]);
    expect(result.errors).toEqual([
      {
        // Only this post's own account, never the approved one beside it.
        heldRelease: {
          brandSlug: 'main',
          organizationSlug: 'acme',
          releaseId: 'release-1',
          targets: [
            expect.objectContaining({
              credentialId: 'cred-2',
              reason: 'The video is too long.',
              targetId: 'held',
            }),
          ],
        },
        index: 1,
        message: expect.stringMatching(/LinkedIn.*too long.*X.*do not send/i),
      },
    ]);
  });

  it('makes one release with a target per channel for the same content', async () => {
    const inputs: Record<string, unknown>[] = [];
    const { service } = build({
      create: async (input) => {
        inputs.push(input);
        return { id: 'release-1' };
      },
    });
    const post = {
      baseContent: 'how i see every founder by MRR',
      media: [{ assetId: 'asset-1', order: 0 }],
      scheduledDate: '2099-01-01T14:00:00.000Z',
      timezone: 'Europe/Paris',
      title: 'How I see: founder by MRR',
    };

    const result = await service.create(
      'org-1',
      'user-1',
      [
        {
          ...post,
          targets: [{ credentialId: 'cred-x', platform: 'twitter' }],
        },
        {
          ...post,
          targets: [{ credentialId: 'cred-li', platform: 'linkedin' }],
        },
      ],
      { keyBase: 'approval-1' },
    );

    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toMatchObject({
      idempotencyKey: 'approval-1:0',
      targets: [
        { credentialId: 'cred-x', platform: 'twitter' },
        { credentialId: 'cred-li', platform: 'linkedin' },
      ],
    });
    expect(result).toEqual({
      created: [
        { index: 0, releaseId: 'release-1' },
        { index: 1, releaseId: 'release-1' },
      ],
      errors: [],
    });
  });

  it('keeps different content, and a second post to one account, as separate releases', async () => {
    const { createdKeys, service } = build();
    const post = { baseContent: 'same', title: 'same' };

    await service.create(
      'org-1',
      'user-1',
      [
        { ...post, targets: [{ credentialId: 'cred-x', platform: 'twitter' }] },
        { ...post, targets: [{ credentialId: 'cred-x', platform: 'twitter' }] },
        {
          ...post,
          baseContent: 'other',
          targets: [{ credentialId: 'cred-li', platform: 'linkedin' }],
        },
      ],
      { keyBase: 'k' },
    );

    expect(createdKeys).toEqual(['k:0', 'k:1', 'k:2']);
  });

  it('keeps accounts of different brands apart when no brand is named', async () => {
    const { createdKeys, service } = build({
      credentials: [
        { brandId: 'brand-a', id: 'cred-x' },
        { brandId: 'brand-b', id: 'cred-li' },
      ],
    });
    const post = { baseContent: 'same', title: 'same' };

    await service.create(
      'org-1',
      'user-1',
      [
        { ...post, targets: [{ credentialId: 'cred-x', platform: 'twitter' }] },
        {
          ...post,
          targets: [{ credentialId: 'cred-li', platform: 'linkedin' }],
        },
      ],
      { keyBase: 'k' },
    );

    expect(createdKeys).toEqual(['k:0', 'k:1']);
  });

  it('names every position of a merged release that fails', async () => {
    const { service } = build({
      create: async () => {
        throw new BadRequestException('The scheduled time has passed.');
      },
    });
    const post = { baseContent: 'same', title: 'same' };

    const result = await service.create(
      'org-1',
      'user-1',
      [
        { ...post, targets: [{ credentialId: 'cred-x', platform: 'twitter' }] },
        {
          ...post,
          targets: [{ credentialId: 'cred-li', platform: 'linkedin' }],
        },
      ],
      { keyBase: 'k' },
    );

    expect(result.created).toEqual([]);
    expect(result.errors.map((error) => error.index)).toEqual([0, 1]);
  });

  it('names a release that is not an object', async () => {
    const { service } = build();

    const result = await service.create('org-1', 'user-1', ['nope'], {
      keyBase: 'k',
    });

    expect(result.errors).toEqual([
      { index: 0, message: 'Each release must be an object.' },
    ]);
  });
});

describe('PostGroupBatchService.describe', () => {
  it('shows each post as the reviewer reads it, slides in publishing order', async () => {
    const { service } = build({
      brands: [{ id: 'brand-1', label: 'Acme' }],
      credentials: [
        {
          brandId: 'brand-1',
          externalHandle: 'acme',
          externalName: 'Acme IG',
          id: 'cred-1',
        },
      ],
      ingredients: [
        { category: 'image', cdnUrl: 'https://cdn.example.com/a.jpg', id: 'a' },
        { category: 'image', cdnUrl: 'https://cdn.example.com/b.jpg', id: 'b' },
        { category: 'video', cdnUrl: 'https://cdn.example.com/c.mp4', id: 'c' },
      ],
    });

    const description = await service.describe('org-1', 'user-1', [
      {
        baseContent: 'Base text',
        brandId: 'brand-1',
        media: [
          { assetId: 'b', order: 1 },
          { assetId: 'a', order: 0 },
          { assetId: 'c', order: 2 },
        ],
        targets: [
          {
            caption: 'Channel text',
            credentialId: 'cred-1',
            platform: 'instagram',
            scheduledDate: '2026-11-15T08:00:00.000Z',
            timezone: 'Europe/Amsterdam',
          },
        ],
        title: 'Carousel',
      } satisfies Release,
    ]);

    expect(description.brandLabel).toBe('Acme');
    expect(description.brandIds).toEqual(['brand-1']);
    expect(description.posts).toEqual([
      {
        accountHandle: 'acme',
        accountLabel: 'Acme IG',
        channels: [
          {
            accountHandle: 'acme',
            accountLabel: 'Acme IG',
            platform: 'instagram',
            scheduledAt: '2026-11-15T08:00:00.000Z',
            text: 'Channel text',
            timezone: 'Europe/Amsterdam',
          },
        ],
        error: null,
        index: 0,
        isRemoved: false,
        media: [
          {
            assetId: 'a',
            kind: 'image',
            order: 0,
            url: 'https://cdn.example.com/a.jpg',
          },
          {
            assetId: 'b',
            kind: 'image',
            order: 1,
            url: 'https://cdn.example.com/b.jpg',
          },
          {
            assetId: 'c',
            kind: 'video',
            order: 2,
            url: 'https://cdn.example.com/c.mp4',
          },
        ],
        platform: 'instagram',
        releaseId: null,
        scheduledAt: '2026-11-15T08:00:00.000Z',
        text: 'Channel text',
        timezone: 'Europe/Amsterdam',
        title: 'Carousel',
      },
    ]);
  });

  it('signs each slide for the reviewer and the brand of its post when cloud media is private (#13296)', async () => {
    const { service } = build({
      credentials: [{ brandId: 'brand-2', id: 'cred-2' }],
      ingredients: ['a', 'b', 'private'].map((id) => ({
        category: 'image',
        cdnUrl: null,
        id,
      })),
      signedUrls: {
        'brand-1': { a: 'https://cdn.example.com/a.jpg?signature=1' },
        'brand-2': { b: 'https://cdn.example.com/b.jpg?signature=2' },
      },
    });

    const { posts } = await service.describe('org-1', 'user-1', [
      {
        brandId: 'brand-1',
        media: [
          { assetId: 'a', order: 0 },
          { assetId: 'private', order: 1 },
        ],
        title: 'Names its brand',
      } satisfies Release,
      {
        media: [{ assetId: 'b', order: 0 }],
        targets: [{ credentialId: 'cred-2', platform: 'linkedin' }],
        title: 'Takes the brand of its account',
      } satisfies Release,
    ]);

    expect(posts.map((post) => post.media.map((item) => item.url))).toEqual([
      ['https://cdn.example.com/a.jpg?signature=1', null],
      ['https://cdn.example.com/b.jpg?signature=2'],
    ]);
  });

  it('falls back to the release text and time when a target names none', async () => {
    const { service } = build();

    const { posts } = await service.describe('org-1', 'user-1', [
      {
        baseContent: 'Base text',
        scheduledDate: '2026-11-16T08:00:00.000Z',
        targets: [{ platform: 'twitter' }],
        title: 'Post',
      } satisfies Release,
    ]);

    expect(posts[0]).toMatchObject({
      accountHandle: null,
      media: [],
      scheduledAt: '2026-11-16T08:00:00.000Z',
      text: 'Base text',
    });
  });

  it('shows every channel of a release, not only the first (#13003)', async () => {
    const { service } = build({
      credentials: [
        {
          brandId: 'brand-1',
          externalHandle: 'acme',
          externalName: 'Acme IG',
          id: 'cred-1',
        },
        {
          brandId: 'brand-1',
          externalHandle: 'acme-in',
          externalName: 'Acme LinkedIn',
          id: 'cred-2',
        },
      ],
    });

    const { posts } = await service.describe('org-1', 'user-1', [
      {
        baseContent: 'Base text',
        scheduledDate: '2026-11-16T08:00:00.000Z',
        targets: [
          { credentialId: 'cred-1', platform: 'instagram' },
          {
            caption: 'LinkedIn text',
            credentialId: 'cred-2',
            platform: 'linkedin',
            scheduledDate: '2026-11-17T09:00:00.000Z',
            timezone: 'UTC',
          },
        ],
        title: 'Post',
      } satisfies Release,
    ]);

    expect(posts[0]).toMatchObject({
      accountHandle: 'acme',
      platform: 'instagram',
      text: 'Base text',
    });
    expect(posts[0]?.channels).toEqual([
      {
        accountHandle: 'acme',
        accountLabel: 'Acme IG',
        platform: 'instagram',
        scheduledAt: '2026-11-16T08:00:00.000Z',
        text: 'Base text',
        timezone: null,
      },
      {
        accountHandle: 'acme-in',
        accountLabel: 'Acme LinkedIn',
        platform: 'linkedin',
        scheduledAt: '2026-11-17T09:00:00.000Z',
        text: 'LinkedIn text',
        timezone: 'UTC',
      },
    ]);
  });
});
