import { hashToken } from '@api/auth/shared/pkce.util';
import { ContentPreviewsService } from '@api/collections/content-previews/services/content-previews.service';
import {
  addReadyWarmup,
  createWarmupClient,
  createWarmupTables,
} from '@api/endpoints/admin/warmup-accounts/warmup-accounts.testing';
import { WarmupPreviewsService } from '@api/endpoints/admin/warmup-accounts/warmup-previews.service';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { asConfigService } from '@libs/config/config.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

vi.unmock('@genfeedai/prisma');

const DAY_MS = 24 * 60 * 60 * 1000;

function createWorld() {
  const tables = createWarmupTables();
  const client = createWarmupClient(tables, () => undefined);
  const warmup = addReadyWarmup(tables);
  const other = addReadyWarmup(tables, '2');
  const post = (id: string, values: Record<string, unknown> = {}) =>
    tables.insert('post', {
      brandId: 'brand-1',
      description: 'Invoices should take a minute.',
      id,
      organizationId: 'org-1',
      parentId: null,
      platform: 'linkedin',
      publishedAt: null,
      status: 'draft',
      ...values,
    });
  post('draft-1');
  post('published', { publishedAt: new Date(), status: 'public' });
  post('reply', { parentId: 'draft-1' });
  post('other-brand', { brandId: 'brand-2' });
  post('other-organization', { organizationId: 'org-2' });
  const prisma = asPrismaService(client);
  const service = new WarmupPreviewsService(
    prisma,
    new ContentPreviewsService(prisma, {} as AuthorizedMediaUrlService),
    asConfigService({ get: () => 'https://genfeed.ai/' }),
  );
  return { other, service, tables, warmup };
}

describe('WarmupPreviewsService', () => {
  let world: ReturnType<typeof createWorld>;

  beforeEach(() => {
    world = createWorld();
  });

  const mint = (postIds = ['draft-1'], expiresInDays?: number) =>
    world.service.mint('warmup-1', 'operator', {
      postIds,
      ...(expiresInDays ? { expiresInDays } : {}),
    });

  it('returns the address once, stores only the token hash and audits it', async () => {
    const link = await mint();

    expect(link.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(link.url).toBe(`https://genfeed.ai/@brand-1/invite/${link.token}`);
    const [stored] = world.tables.table('contentPreview');
    expect(stored).toMatchObject({
      organizationId: 'org-1',
      tokenHash: hashToken(link.token ?? ''),
      warmupAccountId: 'warmup-1',
    });
    expect(JSON.stringify([stored, world.warmup.account])).not.toContain(
      link.token,
    );
    expect(world.warmup.account.auditEvents).toEqual([
      expect.objectContaining({
        actorUserId: 'operator',
        message: `Minted private link ${link.id}.`,
      }),
    ]);

    const [listed] = await world.service.listWithPreviews([
      world.warmup.account as never,
    ]);
    expect(listed.previews).toEqual([
      expect.not.objectContaining({ token: expect.anything() }),
    ]);
  });

  it('lasts 14 days unless the operator says otherwise', async () => {
    const lifetime = async (days?: number) => {
      const link = await mint(['draft-1'], days);
      return Math.round(
        (new Date(link.expiresAt).getTime() - Date.now()) / DAY_MS,
      );
    };

    await expect(lifetime()).resolves.toBe(14);
    await expect(lifetime(3)).resolves.toBe(3);
  });

  it.each([
    'published',
    'reply',
    'other-brand',
    'other-organization',
    'missing',
  ])('refuses to pin the %s post', async (postId) => {
    await expect(mint(['draft-1', postId])).rejects.toMatchObject({
      status: 400,
    });
    expect(world.tables.table('contentPreview')).toEqual([]);
  });

  it('refuses before the brand context is reviewed, and for a claimed or archived workspace', async () => {
    world.warmup.account.diagnostics = { preparation: {}, steps: [] };
    await expect(mint()).rejects.toMatchObject({ status: 400 });

    for (const status of ['CLAIMED', 'ARCHIVED']) {
      world = createWorld();
      world.warmup.account.status = status as never;
      await expect(mint()).rejects.toThrow();
      expect(world.tables.table('contentPreview')).toEqual([]);
    }
  });

  it('revokes and extends only its own workspace link', async () => {
    const link = await mint();

    await expect(
      world.service.revoke('warmup-2', link.id, 'operator'),
    ).rejects.toMatchObject({ status: 404 });

    const extended = await world.service.extend(
      'warmup-1',
      link.id,
      'operator',
      { extendByDays: 7 },
    );
    expect(
      new Date(extended.expiresAt).getTime() -
        new Date(link.expiresAt).getTime(),
    ).toBe(7 * DAY_MS);

    const revoked = await world.service.revoke('warmup-1', link.id, 'operator');
    expect(revoked.revokedAt).toBeDefined();
  });

  it('offers only root drafts of the prepared brand to pin', async () => {
    const view = await world.service.withPreviews(
      world.warmup.account as never,
    );

    expect(view.draftPosts).toEqual([
      {
        id: 'draft-1',
        platform: 'linkedin',
        text: 'Invoices should take a minute.',
      },
    ]);
  });
});
