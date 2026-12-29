import { generateKeyPairSync } from 'node:crypto';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { ClipperFrameUrlService } from '@api/services/media-urls/clipper-frame-url.service';
import { MediaDeliveryResponseInterceptor } from '@api/services/media-urls/media-delivery-response.interceptor';
import { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { setRequestMediaScope } from '@api/services/media-urls/request-media-scope';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';

vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => true,
}));

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { format: 'pem', type: 'pkcs1' },
  publicKeyEncoding: { format: 'pem', type: 'spki' },
});

const AVATAR = 'https://cdn.genfeed.ai/ingredients/social-avatars/cred-1';

const noClipperFrames = {
  projectFrames: async () => [],
} as unknown as ClipperFrameUrlService;

interface ClipperProjectRow {
  brandId: string | null;
  id: string;
  organizationId: string;
  userId: string;
}

function createInterceptor(
  publicBrandAssets: { assetId: string; url: string | null }[] = [],
  clipperProjects: ClipperProjectRow[] = [],
): MediaDeliveryResponseInterceptor {
  const issuer = {
    projectAssets: async () => [],
    projectIngredients: async () => [],
    projectPublicBrandAssets: async () => publicBrandAssets,
    projectPublicIngredients: async () => [],
  } as unknown as AuthorizedMediaUrlService;
  const config = asConfigService({
    isAuthorizedMediaDeliveryEnabled: true,
    mediaUrlConfig: {
      cdnUrl: 'https://cdn.genfeed.ai',
      signing: { keyPairId: 'KEYPAIR', privateKey, ttlSeconds: 900 },
    },
  });
  const prisma = asPrismaService({
    clipperProject: {
      findMany: async ({
        where,
      }: {
        where: { id: { in: string[] }; organizationId: string };
      }) =>
        clipperProjects.filter(
          (project) =>
            where.id.in.includes(project.id) &&
            project.organizationId === where.organizationId,
        ),
    },
  });
  return new MediaDeliveryResponseInterceptor(
    issuer,
    config,
    new ClipperFrameUrlService(prisma, new MediaUrlService(config)),
  );
}

async function respond(
  response: unknown,
  user?: Partial<AuthenticatedUser>,
  publicBrandAssets: { assetId: string; url: string | null }[] = [],
  clipperProjects: ClipperProjectRow[] = [],
): Promise<unknown> {
  const context = {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
  const next: CallHandler = { handle: () => of(response) };
  return lastValueFrom(
    createInterceptor(publicBrandAssets, clipperProjects).intercept(
      context,
      next,
    ),
  );
}

describe('MediaDeliveryResponseInterceptor social avatars', () => {
  it('signs the mirrored avatar CDN URL on an organization response', async () => {
    const result = (await respond(
      { data: { attributes: { externalAvatar: AVATAR }, id: 'cred-1' } },
      { id: 'user-1', organizationId: 'org-1' },
    )) as { data: { attributes: { externalAvatar: string } } };

    const signed = new URL(result.data.attributes.externalAvatar);
    expect(`${signed.origin}${signed.pathname}`).toBe(AVATAR);
    expect(signed.searchParams.get('Key-Pair-Id')).toBe('KEYPAIR');
    expect(signed.searchParams.get('Signature')).toBeTruthy();
    expect(signed.searchParams.get('Expires')).toBeTruthy();
  });

  it('signs it on a public response too, since the prefix only holds profile photos', async () => {
    const result = (await respond({ avatarUrl: AVATAR })) as {
      avatarUrl: string;
    };
    expect(
      new URL(result.avatarUrl).searchParams.get('Signature'),
    ).toBeTruthy();
  });

  it('leaves provider-hosted avatars untouched', async () => {
    const provider = 'https://pbs.twimg.com/profile_images/1/a.jpg';
    expect(await respond({ externalAvatar: provider })).toEqual({
      externalAvatar: provider,
    });
  });
});

describe('MediaDeliveryResponseInterceptor Clipper still pictures', () => {
  const project: ClipperProjectRow = {
    brandId: 'brand-1',
    id: 'project-1',
    organizationId: 'org-1',
    userId: 'user-1',
  };
  const stored = (frameId: string) =>
    `https://cdn.genfeed.ai/ingredients/images/organizations/org-1/clips/project-1/reference-frames/${frameId}.jpg`;
  const frame = (id: string, fields: Record<string, unknown> = {}) => ({
    assetId: id,
    diagnostics: [],
    id,
    status: 'available',
    timestampSeconds: 20,
    url: stored(id),
    ...fields,
  });
  const urls = async (
    candidates: Record<string, unknown>[],
    user: Partial<AuthenticatedUser> | undefined,
    projects = [project],
  ) => {
    const response = {
      data: {
        attributes: { referenceFrames: { candidates, status: 'ready' } },
        id: 'project-1',
        type: 'clipper-project',
      },
    };
    const result = (await respond(
      response,
      user,
      [],
      projects,
    )) as typeof response;
    return result.data.attributes.referenceFrames.candidates.map(({ url }) =>
      typeof url === 'string' ? new URL(url) : url,
    );
  };
  const member = { brandId: 'brand-1', id: 'user-2', organizationId: 'org-1' };

  it('signs every picture of a project the member can open', async () => {
    const signed = (await urls(
      [frame('frame-1-20000'), frame('frame-2-60000')],
      member,
    )) as URL[];

    expect(signed.map((url) => `${url.origin}${url.pathname}`)).toEqual([
      stored('frame-1-20000'),
      stored('frame-2-60000'),
    ]);
    for (const url of signed)
      expect(url.searchParams.get('Signature')).toBeTruthy();
  });

  it('signs the picture of the project, not a link stored with it', async () => {
    const [url] = (await urls(
      [
        frame('frame-1-20000', {
          storageKey: 'ingredients/images/private',
          url: 'https://cdn.genfeed.ai/ingredients/images/private',
        }),
      ],
      member,
    )) as URL[];

    expect(`${url.origin}${url.pathname}`).toBe(stored('frame-1-20000'));
  });

  it.each([
    ['another organization', [{ ...project, organizationId: 'org-2' }], member],
    ['another brand', [project], { ...member, brandId: 'brand-2' }],
    ['a visitor', [project], undefined],
  ])('withholds the pictures from %s', async (_who, projects, user) => {
    expect(await urls([frame('frame-1-20000')], user, projects)).toEqual([
      null,
    ]);
  });

  it('signs no picture under a made-up name or without a file', async () => {
    expect(
      await urls(
        [
          frame('../../other/frame-1-20000'),
          frame('frame-2-60000', { status: 'failed' }),
        ],
        member,
      ),
    ).toEqual([null, null]);
  });
});

describe('MediaDeliveryResponseInterceptor public brand profile', () => {
  const publicBrand = {
    data: {
      attributes: { slug: 'genfeedai' },
      id: 'brand-1',
      relationships: { logo: { data: { id: 'logo-1', type: 'asset' } } },
      type: 'brand',
    },
    included: [
      {
        attributes: {
          category: 'LOGO',
          cdnUrl: 'https://cdn.genfeed.ai/logos/logo-1',
        },
        id: 'logo-1',
        type: 'asset',
      },
    ],
  };

  it('gives an anonymous visitor the signed logo of a public brand', async () => {
    const result = (await respond(publicBrand, undefined, [
      {
        assetId: 'logo-1',
        url: 'https://cdn.genfeed.ai/logos/logo-1?Signature=s',
      },
    ])) as { included: { attributes: { cdnUrl: string | null } }[] };

    expect(result.included[0].attributes.cdnUrl).toBe(
      'https://cdn.genfeed.ai/logos/logo-1?Signature=s',
    );
  });

  it('withholds the logo when the brand is not public instead of leaving it unsigned', async () => {
    const result = (await respond(publicBrand, undefined, [
      { assetId: 'logo-1', url: null },
    ])) as { included: { attributes: { cdnUrl: string | null } }[] };

    expect(result.included[0].attributes.cdnUrl).toBeNull();
  });
});

describe('MediaDeliveryResponseInterceptor cross-organization previews', () => {
  const READY_GRANT = {
    expiresAt: '2026-11-03T17:00:00.000Z',
    id: 'asset-other-org',
    purpose: 'preview' as const,
    state: 'READY' as const,
    url: 'https://cdn.genfeed.ai/ingredients/images/asset-other-org?Signature=s',
  };
  // The organization read resolves nothing: the asset belongs to another tenant.
  const issuer = {
    projectAssets: async () => [],
    projectIngredients: async () => [],
    projectIngredientsForPlatformAdmin: async () => [
      { grant: READY_GRANT, ingredientId: 'asset-other-org', metadataId: null },
    ],
    projectPublicBrandAssets: async () => [],
    projectPublicIngredients: async () => [],
  } as unknown as AuthorizedMediaUrlService;
  const config = asConfigService({
    isAuthorizedMediaDeliveryEnabled: true,
    mediaUrlConfig: {
      cdnUrl: 'https://cdn.genfeed.ai',
      signing: { keyPairId: 'KEYPAIR', privateKey, ttlSeconds: 900 },
    },
  });
  const listing = [
    { category: 'IMAGE', cdnUrl: null, id: 'asset-other-org', s3Key: null },
  ];

  async function list(user: Partial<AuthenticatedUser>) {
    const context = {
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    } as unknown as ExecutionContext;
    const next: CallHandler = { handle: () => of(listing) };
    return (await lastValueFrom(
      new MediaDeliveryResponseInterceptor(
        issuer,
        config,
        noClipperFrames,
      ).intercept(context, next),
    )) as { cdnUrl: string | null; mediaDelivery: { state: string } }[];
  }

  it('gives a platform admin a preview URL for an asset of another organization', async () => {
    const [asset] = await list({
      id: 'admin-1',
      isSuperAdmin: true,
      organizationId: 'org-admin',
    });

    expect(asset.mediaDelivery.state).toBe('READY');
    expect(asset.cdnUrl).toBe(READY_GRANT.url);
  });

  it('leaves an ordinary member with no preview for an asset outside their organization', async () => {
    const [asset] = await list({
      id: 'member-1',
      organizationId: 'org-member',
    });

    expect(asset.mediaDelivery.state).toBe('UNSUPPORTED');
    expect(asset.cdnUrl).toBeNull();
  });
});

describe('MediaDeliveryResponseInterceptor thread media scope (#9962)', () => {
  const organizationId = 'org-1';
  const threadScope = {
    organizationId,
    participantUserIds: ['user-1', 'owner-1'],
    userId: 'user-1',
  };

  async function projectWith(
    registered: typeof threadScope | undefined,
    user: Partial<AuthenticatedUser>,
  ) {
    const projectIngredients = vi.fn().mockResolvedValue([]);
    const issuer = {
      projectAssets: async () => [],
      projectIngredients,
    } as unknown as AuthorizedMediaUrlService;
    const config = asConfigService({
      isAuthorizedMediaDeliveryEnabled: true,
      mediaUrlConfig: { cdnUrl: 'https://cdn.genfeed.ai' },
    });
    const request = { user };
    if (registered) setRequestMediaScope(request, registered);
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    const next: CallHandler = {
      handle: () =>
        of({
          category: 'IMAGE',
          cdnUrl: 'https://x.test/a',
          id: 'ingredient-1',
        }),
    };
    await lastValueFrom(
      new MediaDeliveryResponseInterceptor(
        issuer,
        config,
        noClipperFrames,
      ).intercept(context, next),
    );
    return projectIngredients;
  }

  it('projects the thread media under the scope the route registered for the same member', async () => {
    const projectIngredients = await projectWith(threadScope, {
      id: 'user-1',
      organizationId,
      userId: 'user-1',
    });
    expect(projectIngredients).toHaveBeenCalledWith(threadScope, [
      'ingredient-1',
    ]);
  });

  it('ignores a registered scope that belongs to another member', async () => {
    const projectIngredients = await projectWith(threadScope, {
      id: 'user-2',
      organizationId,
      userId: 'user-2',
    });
    expect(projectIngredients).toHaveBeenCalledWith(
      { brandId: undefined, organizationId, userId: 'user-2' },
      ['ingredient-1'],
    );
  });

  it('keeps the session scope when no thread route registered one', async () => {
    const projectIngredients = await projectWith(undefined, {
      id: 'user-1',
      organizationId,
      userId: 'user-1',
    });
    expect(projectIngredients).toHaveBeenCalledWith(
      { brandId: undefined, organizationId, userId: 'user-1' },
      ['ingredient-1'],
    );
  });
});

describe('MediaDeliveryResponseInterceptor on an unauthenticated response with no media', () => {
  it('reads nothing from the database, health check included', async () => {
    const queries: string[] = [];
    const prisma = new Proxy(
      {},
      {
        get: (_target, model: string) =>
          new Proxy(
            {},
            {
              get: (_inner, method: string) => async () => {
                queries.push(`${model}.${method}`);
                return [];
              },
            },
          ),
      },
    );
    const urls = { buildUrl: () => 'https://cdn.genfeed.ai/unused' };
    const issuer = new AuthorizedMediaUrlService(
      prisma as never,
      { isAuthorizedMediaDeliveryEnabled: true } as never,
      urls as never,
      { error: () => undefined, warn: () => undefined } as never,
    );
    const config = asConfigService({
      isAuthorizedMediaDeliveryEnabled: true,
      mediaUrlConfig: { cdnUrl: 'https://cdn.genfeed.ai' },
    });
    const interceptor = new MediaDeliveryResponseInterceptor(
      issuer,
      config,
      noClipperFrames,
    );
    const context = {
      switchToHttp: () => ({ getRequest: () => ({}) }),
    } as unknown as ExecutionContext;

    const healthPayload = { status: 'ok' };
    const emptyPayload = { data: null };
    const health = await lastValueFrom(
      interceptor.intercept(context, { handle: () => of(healthPayload) }),
    );
    const empty = await lastValueFrom(
      interceptor.intercept(context, { handle: () => of(emptyPayload) }),
    );

    expect(health).toBe(healthPayload);
    expect(empty).toBe(emptyPayload);
    expect(queries).toEqual([]);
  });

  it('projects signed thumbnailUrl alongside cdnUrl and strips raw thumbnailKey', async () => {
    const issuer = {
      projectAssets: vi.fn().mockResolvedValue([]),
      projectIngredients: vi.fn().mockResolvedValue([
        {
          grant: {
            expiresAt: null,
            id: 'img-thumb-1',
            purpose: 'preview',
            state: 'READY',
            thumbnailUrl:
              'https://cdn.genfeed.ai/ingredients/images/img-thumb-1-thumb.webp?Signature=t',
            url: 'https://cdn.genfeed.ai/ingredients/images/img-thumb-1.png?Signature=f',
          },
          ingredientId: 'img-thumb-1',
          metadataId: null,
        },
      ]),
    } as unknown as AuthorizedMediaUrlService;
    const config = asConfigService({
      isAuthorizedMediaDeliveryEnabled: true,
      mediaUrlConfig: { cdnUrl: 'https://cdn.genfeed.ai' },
    });
    const interceptor = new MediaDeliveryResponseInterceptor(
      issuer,
      config,
      noClipperFrames,
    );
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          user: { id: 'user-1', organizationId: 'org-1', userId: 'user-1' },
        }),
      }),
    } as unknown as ExecutionContext;

    const projected = (await lastValueFrom(
      interceptor.intercept(context, {
        handle: () =>
          of({
            category: 'IMAGE',
            cdnUrl: null,
            id: 'img-thumb-1',
            s3Key: 'ingredients/images/img-thumb-1.png',
            thumbnailKey: 'ingredients/images/img-thumb-1-thumb.webp',
            thumbnailUrl: null,
          }),
      }),
    )) as {
      cdnUrl: string | null;
      s3Key: string | null;
      thumbnailKey: string | null;
      thumbnailUrl: string | null;
    };

    expect(projected.cdnUrl).toBe(
      'https://cdn.genfeed.ai/ingredients/images/img-thumb-1.png?Signature=f',
    );
    expect(projected.thumbnailUrl).toBe(
      'https://cdn.genfeed.ai/ingredients/images/img-thumb-1-thumb.webp?Signature=t',
    );
    expect(projected.s3Key).toBeNull();
    expect(projected.thumbnailKey).toBeNull();
  });
});

describe('MediaDeliveryResponseInterceptor claimed Clipper projects', () => {
  const libraryRow = (id: string) => ({
    brandId: null,
    category: 'VIDEO',
    fileSize: null,
    generationCompletedAt: null,
    id,
    isPublic: false,
    metadataId: null,
    mimeType: 'video/mp4',
    organizationId: 'org-1',
    s3Key: `ingredients/videos/${id}`,
    scope: 'USER',
    status: 'UPLOADED',
    storageExpiredAt: null,
    thumbnailKey: null,
    userId: 'user-1',
    version: 1,
  });
  const rows = [libraryRow('claimed-source'), libraryRow('claimed-clip')];
  const response = {
    clip: {
      ingredientId: 'claimed-clip',
      projectId: 'project-1',
      videoUrl: 'https://cdn.genfeed.ai/ingredients/videos/claimed-clip',
    },
    project: {
      source: {
        artifact: {
          mediaUrl: 'https://cdn.genfeed.ai/ingredients/videos/claimed-source',
        },
        ingredientId: 'claimed-source',
      },
    },
  };

  /** Reads through the real signing service, over an in-memory Library. */
  async function readAs(
    user: Partial<AuthenticatedUser>,
    state: {
      deletedIds?: string[];
      idsUsedByPosts?: string[];
      storageExpiredAt?: Date;
    } = {},
  ) {
    const { deletedIds = [], idsUsedByPosts = [] } = state;
    const storageExpiredAt = state.storageExpiredAt ?? null;
    const config = asConfigService({
      isAuthorizedMediaDeliveryEnabled: true,
      isCdnSigningEnabled: true,
      mediaUrlConfig: {
        cdnUrl: 'https://cdn.genfeed.ai',
        signing: { keyPairId: 'KEYPAIR', privateKey, ttlSeconds: 900 },
      },
    });
    const prisma = asPrismaService({
      ingredient: {
        findMany: async ({
          where,
        }: {
          where: {
            id: { in: string[] };
            isDeleted?: boolean;
            organizationId: string;
          };
        }) =>
          rows
            .filter(
              (row) =>
                where.id.in.includes(row.id) &&
                row.organizationId === where.organizationId &&
                // Without a plain flag the read also takes what posts still use.
                (where.isDeleted === undefined
                  ? !deletedIds.includes(row.id) ||
                    idsUsedByPosts.includes(row.id)
                  : deletedIds.includes(row.id) === where.isDeleted),
            )
            .map((row) => ({ ...row, storageExpiredAt })),
      },
      personaGrant: { findMany: async () => [] },
      post: { findFirst: async () => null },
    });
    const issuer = new AuthorizedMediaUrlService(
      prisma,
      config,
      {
        buildUrl: (key: string) => `https://cdn.genfeed.ai/${key}?Signature=s`,
      } as unknown as MediaUrlService,
      createMockLogger(),
    );
    const context = {
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    } as unknown as ExecutionContext;
    return (await lastValueFrom(
      new MediaDeliveryResponseInterceptor(
        issuer,
        config,
        noClipperFrames,
      ).intercept(context, {
        handle: () => of(response),
      }),
    )) as typeof response;
  }

  it('gives the claiming member playable links for the source and the clip', async () => {
    const result = await readAs({ id: 'user-1', organizationId: 'org-1' });

    expect(result.clip.videoUrl).toBe(`${response.clip.videoUrl}?Signature=s`);
    expect(result.project.source.artifact.mediaUrl).toBe(
      `${response.project.source.artifact.mediaUrl}?Signature=s`,
    );
  });

  it('never signs either link for a member of another organization', async () => {
    expect(await readAs({ id: 'user-2', organizationId: 'org-2' })).toEqual(
      response,
    );
  });

  it('tells the member that a file has expired instead of signing a dead link', async () => {
    const result = await readAs(
      { id: 'user-1', organizationId: 'org-1' },
      { storageExpiredAt: new Date('2026-12-27T00:00:00.000Z') },
    );

    const storageExpiredAt = '2026-12-27T00:00:00.000Z';
    expect(result.clip).toEqual({ ...response.clip, storageExpiredAt });
    expect(result.project.source).toEqual({
      ...response.project.source,
      storageExpiredAt,
    });
  });

  const deletedIds = ['claimed-source', 'claimed-clip'];

  it.each([
    ['', []],
    [' although a post still uses it', deletedIds],
  ])(
    'tells the member that a file was deleted from the Library%s',
    async (_case, idsUsedByPosts) => {
      const member = { id: 'user-1', organizationId: 'org-1' };
      const result = await readAs(member, { deletedIds, idsUsedByPosts });

      expect(result.clip).toEqual({
        ...response.clip,
        isDeletedFromLibrary: true,
      });
      expect(result.project.source).toEqual({
        ...response.project.source,
        isDeletedFromLibrary: true,
      });

      const restored = await readAs(member);
      expect(restored.clip).not.toHaveProperty('isDeletedFromLibrary');
      expect(restored.clip.videoUrl).toContain('?Signature=s');
    },
  );

  it.each([
    ['another organization', { id: 'user-2', organizationId: 'org-2' }],
    [
      'a teammate who may not see it',
      { id: 'user-3', organizationId: 'org-1' },
    ],
  ])(
    'answers %s the same for a deleted, a live and a missing record',
    async (_who, user) => {
      expect(await readAs(user, { deletedIds })).toEqual(response);
      expect(await readAs(user)).toEqual(response);
    },
  );
});
