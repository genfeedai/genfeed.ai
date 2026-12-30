import { hashToken } from '@api/auth/shared/pkce.util';
import { ContentPreviewsService } from '@api/collections/content-previews/services/content-previews.service';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import {
  ContentPreviewSerializer,
  getDeserializer,
  PublicContentPreviewSerializer,
} from '@genfeedai/serializers';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { beforeEach, describe, expect, it } from 'vitest';

const ORG = 'org_1';
const OTHER_ORG = 'org_2';
const BRAND = 'brand_1';
const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.now();

interface Row {
  [key: string]: unknown;
}

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (value && typeof value === 'object' && !(value instanceof Date)) {
      if ('in' in value) return (value.in as unknown[]).includes(row[key]);
      if ('notIn' in value)
        return !(value.notIn as unknown[]).includes(row[key]);
    }
    return row[key] === value;
  });
}

function draft(id: string, overrides: Row = {}): Row {
  return {
    brandId: BRAND,
    description: 'Invoices should take a minute.',
    id,
    ingredientLinks: [],
    isDeleted: false,
    organizationId: ORG,
    parentId: null,
    platform: 'twitter',
    publishedAt: null,
    status: 'draft',
    ...overrides,
  };
}

/** A small in-memory stand-in for the tables a private link reads and writes. */
function createWorld() {
  const previews: Row[] = [];
  const posts: Row[] = [draft('post_x')];
  const assets: Row[] = [];
  const accounts: Row[] = [
    {
      customerUserId: 'customer_1',
      diagnostics: {},
      id: 'warmup_1',
      isDeleted: false,
      operatorUserId: 'operator_1',
      organizationId: ORG,
      status: 'PROVISIONED',
    },
  ];
  const brand: Row = {
    agentConfig: { voice: { tone: 'Warm' } },
    description: 'We make invoices simple.',
    id: BRAND,
    isDeleted: false,
    label: 'Northwind',
    organizationId: ORG,
    slug: 'northwind',
  };
  let signature = 0;
  const signed = (id: string) => `https://media.test/${id}?sig=${++signature}`;
  const mediaUrls = {
    projectAssets: async (_scope: unknown, ids: string[]) =>
      ids.map((assetId) => ({ assetId, url: signed(assetId) })),
    projectIngredients: async (_scope: unknown, ids: string[]) =>
      ids.map((ingredientId) => ({
        grant: {
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          state: 'READY',
          url: signed(ingredientId),
        },
        ingredientId,
      })),
  };
  const find =
    (rows: () => Row[]) =>
    async ({ where }: { where: Row }) =>
      rows().find((row) => matches(row, where)) ?? null;
  const prisma = {
    asset: { findFirst: find(() => assets) },
    brand: { findFirst: find(() => [brand]) },
    contentPreview: {
      create: async ({ data }: { data: Row }) => {
        const row: Row = {
          ...data,
          claimedAt: null,
          createdAt: new Date(NOW),
          ctaClickCount: 0,
          firstViewedAt: null,
          id: `preview_${previews.length + 1}`,
          isDeleted: false,
          lastViewedAt: null,
          revokedAt: null,
          updatedAt: new Date(NOW),
          viewCount: 0,
        };
        previews.push(row);
        return row;
      },
      findFirst: find(() => previews),
      findMany: async ({ where }: { where: Row }) =>
        previews.filter((row) => matches(row, where)),
      update: async ({ data, where }: { data: Row; where: Row }) => {
        const row = previews.find((item) => matches(item, where));
        Object.assign(row ?? {}, data);
        return row;
      },
      updateMany: async ({ data, where }: { data: Row; where: Row }) => {
        for (const row of previews.filter((item) => matches(item, where)))
          for (const [key, value] of Object.entries(data))
            row[key] =
              value && typeof value === 'object' && 'increment' in value
                ? Number(row[key]) + Number(value.increment)
                : value;
        return { count: 1 };
      },
    },
    post: {
      findMany: async ({ where }: { where: Row }) =>
        posts.filter((row) => matches(row, where)),
    },
    warmupAccount: { findFirst: find(() => accounts) },
  };
  const service = new ContentPreviewsService(
    asPrismaService(prisma),
    mediaUrls as unknown as AuthorizedMediaUrlService,
  );
  return { accounts, assets, posts, previews, service };
}

describe('ContentPreviewsService', () => {
  let world: ReturnType<typeof createWorld>;

  beforeEach(() => {
    world = createWorld();
  });

  const mint = (overrides: { expiresAt?: Date; postIds?: string[] } = {}) =>
    world.service.create({
      brandId: BRAND,
      createdByUserId: 'operator_1',
      expiresAt: overrides.expiresAt ?? new Date(NOW + 14 * DAY_MS),
      items: (overrides.postIds ?? ['post_x']).map((id) => ({
        id,
        kind: 'POST' as const,
      })),
      organizationId: ORG,
      warmupAccountId: 'warmup_1',
    });

  const read = async (token: string) =>
    world.service.project(await world.service.resolveOpen(token));

  it('hands out a 256-bit token and stores only its hash', async () => {
    const first = await mint();
    const second = await mint();

    expect(first.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first.token).not.toBe(second.token);
    expect(first.preview.tokenHash).toBe(hashToken(first.token));
    expect(JSON.stringify(world.previews)).not.toContain(first.token);
  });

  it('answers unknown, malformed, expired, revoked, archived and claimed links with one 404', async () => {
    const expired = await mint({ expiresAt: new Date(NOW - 1000) });
    const revoked = await mint();
    await world.service.revoke(ORG, 'warmup_1', revoked.preview.id);
    const open = await mint();
    const answer = (token: string) =>
      world.service.resolveOpen(token).then(
        () => 'open',
        (error: { response: unknown }) => JSON.stringify(error.response),
      );

    const answers = [
      await answer('unknown-token'),
      await answer('x'.repeat(43)),
      await answer(expired.token),
      await answer(revoked.token),
    ];
    for (const status of ['ARCHIVED', 'CLAIMED']) {
      world.accounts[0].status = status;
      answers.push(await answer(open.token));
    }

    expect(answers).not.toContain('open');
    expect(new Set(answers).size).toBe(1);
  });

  it('shows pinned drafts in order, with thread replies and fresh media URLs on every read', async () => {
    world.posts.push(
      draft('post_y', {
        description: '<p>Hello <strong>there</strong></p>',
        ingredientLinks: [
          { ingredient: { category: 'IMAGE' }, ingredientId: 'image_1' },
          { ingredient: { category: 'VIDEO' }, ingredientId: 'video_1' },
        ],
        platform: 'instagram',
      }),
      draft('reply_1', { description: 'And a reply.', parentId: 'post_x' }),
    );
    const { token } = await mint({ postIds: ['post_y', 'post_x'] });

    const first = await read(token);
    const second = await read(token);

    expect(first.items.map((item) => item.platform)).toEqual([
      'instagram',
      'twitter',
    ]);
    expect(first.items[0].text).toBe('Hello there');
    expect(first.items[0].media.map((media) => media.kind)).toEqual([
      'image',
      'video',
    ]);
    expect(first.items[1].replies.map((reply) => reply.text)).toEqual([
      'And a reply.',
    ]);
    expect(second.items[0].media[0].url).not.toBe(first.items[0].media[0].url);
  });

  it('shows a draft with no network yet without inventing one', async () => {
    world.posts.push(draft('post_n', { platform: null }));
    const { token } = await mint({ postIds: ['post_n'] });

    expect((await read(token)).items[0].platform).toBeNull();
  });

  it('never shows a post that is published, scheduled, deleted or in another organization', async () => {
    world.posts.push(
      draft('published', { publishedAt: new Date(NOW), status: 'public' }),
      draft('scheduled', { status: 'scheduled' }),
      draft('deleted', { isDeleted: true }),
      draft('foreign', { organizationId: OTHER_ORG }),
      draft('other_brand', { brandId: 'brand_2' }),
      draft('foreign_reply', {
        organizationId: OTHER_ORG,
        parentId: 'post_x',
      }),
    );
    const { token } = await mint({
      postIds: [
        'published',
        'scheduled',
        'deleted',
        'foreign',
        'other_brand',
        'post_x',
      ],
    });

    const preview = await read(token);

    expect(preview.items).toHaveLength(1);
    expect(preview.items[0].replies).toEqual([]);
  });

  it('serializes only the allowlisted fields, and no internal ids, diagnostics or addresses', async () => {
    Object.assign(world.accounts[0], {
      diagnostics: { error: 'secret', preparation: { grant: { amount: 500 } } },
      leadEmail: 'lead@example.com',
    });
    const { token } = await mint();

    const document = PublicContentPreviewSerializer.serialize({
      ...(await read(token)),
      isClaimable: true,
    }) as { data: { attributes: Record<string, unknown> } };

    expect(Object.keys(document.data.attributes).sort()).toEqual([
      'brand',
      'expiresAt',
      'handle',
      'isClaimable',
      'items',
    ]);
    expect(document.data.attributes.handle).toBe('northwind');
    // Nothing reviewed yet, so the name is all the brand context there is.
    expect(Object.keys(document.data.attributes.brand as object)).toEqual([
      'name',
    ]);
    expect(JSON.stringify(document)).not.toMatch(
      /org_1|brand_1|operator_1|customer_1|warmup_1|post_x|tokenHash|diagnostics|secret|credit|grant|lead@example/i,
    );
  });

  it('keeps nested names and values through the JSON:API round trip', async () => {
    world.posts.push(
      draft('reply_1', { description: 'And a reply.', parentId: 'post_x' }),
    );
    const { preview, token } = await mint();
    const content = { ...(await read(token)), isClaimable: false };

    expect(
      getDeserializer(PublicContentPreviewSerializer.serialize(content)),
    ).toEqual(content);
    const view = world.service.toView(preview);
    expect(getDeserializer(ContentPreviewSerializer.serialize(view))).toEqual(
      view,
    );
  });

  it('counts views and claim clicks, keeping them after revoke', async () => {
    const { preview, token } = await mint();
    const open = await world.service.resolveOpen(token);

    await world.service.recordView(open);
    await world.service.recordView(open);
    await world.service.recordClaimClick(open);
    await world.service.revoke(ORG, 'warmup_1', preview.id);

    const listed = await world.service.listForWarmups(['warmup_1']);
    expect(listed.get('warmup_1')).toEqual([
      expect.objectContaining({
        ctaClickCount: 1,
        revokedAt: expect.any(String),
        viewCount: 2,
      }),
    ]);
    expect(JSON.stringify(listed.get('warmup_1'))).not.toContain(token);
  });

  it('extends from the later of now and the current expiry and never un-revokes', async () => {
    const { preview, token } = await mint();

    const extended = await world.service.extend(ORG, 'warmup_1', preview.id, 7);
    expect(extended.expiresAt.getTime()).toBe(NOW + 21 * DAY_MS);

    await world.service.revoke(ORG, 'warmup_1', preview.id);
    await world.service.extend(ORG, 'warmup_1', preview.id, 7);
    await expect(world.service.resolveOpen(token)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('cannot revoke or extend a link through another organization', async () => {
    const { preview } = await mint();

    await expect(
      world.service.revoke(OTHER_ORG, 'warmup_1', preview.id),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      world.service.extend(OTHER_ORG, 'warmup_1', preview.id, 7),
    ).rejects.toMatchObject({ status: 404 });
    expect(world.previews[0].revokedAt).toBeNull();
  });
});
