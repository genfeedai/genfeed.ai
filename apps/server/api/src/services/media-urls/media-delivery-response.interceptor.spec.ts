import { generateKeyPairSync } from 'node:crypto';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { MediaDeliveryResponseInterceptor } from '@api/services/media-urls/media-delivery-response.interceptor';
import { setRequestMediaScope } from '@api/services/media-urls/request-media-scope';
import type { ConfigService } from '@libs/config/config.service';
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

function createInterceptor(
  publicBrandAssets: { assetId: string; url: string | null }[] = [],
): MediaDeliveryResponseInterceptor {
  const issuer = {
    projectAssets: async () => [],
    projectIngredients: async () => [],
    projectPublicBrandAssets: async () => publicBrandAssets,
    projectPublicIngredients: async () => [],
  } as unknown as AuthorizedMediaUrlService;
  const config = {
    isAuthorizedMediaDeliveryEnabled: true,
    mediaUrlConfig: {
      cdnUrl: 'https://cdn.genfeed.ai',
      signing: { keyPairId: 'KEYPAIR', privateKey, ttlSeconds: 900 },
    },
  } as unknown as ConfigService;
  return new MediaDeliveryResponseInterceptor(issuer, config);
}

async function respond(
  response: unknown,
  user?: Partial<AuthenticatedUser>,
  publicBrandAssets: { assetId: string; url: string | null }[] = [],
): Promise<unknown> {
  const context = {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
  const next: CallHandler = { handle: () => of(response) };
  return lastValueFrom(
    createInterceptor(publicBrandAssets).intercept(context, next),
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
  const config = {
    isAuthorizedMediaDeliveryEnabled: true,
    mediaUrlConfig: {
      cdnUrl: 'https://cdn.genfeed.ai',
      signing: { keyPairId: 'KEYPAIR', privateKey, ttlSeconds: 900 },
    },
  } as unknown as ConfigService;
  const listing = [
    { category: 'IMAGE', cdnUrl: null, id: 'asset-other-org', s3Key: null },
  ];

  async function list(user: Partial<AuthenticatedUser>) {
    const context = {
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    } as unknown as ExecutionContext;
    const next: CallHandler = { handle: () => of(listing) };
    return (await lastValueFrom(
      new MediaDeliveryResponseInterceptor(issuer, config).intercept(
        context,
        next,
      ),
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
    const config = {
      isAuthorizedMediaDeliveryEnabled: true,
      mediaUrlConfig: { signing: {} },
    } as unknown as ConfigService;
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
      new MediaDeliveryResponseInterceptor(issuer, config).intercept(
        context,
        next,
      ),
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
    const config = {
      isAuthorizedMediaDeliveryEnabled: true,
      mediaUrlConfig: { cdnUrl: 'https://cdn.genfeed.ai' },
    } as unknown as ConfigService;
    const interceptor = new MediaDeliveryResponseInterceptor(issuer, config);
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
    const config = {
      isAuthorizedMediaDeliveryEnabled: true,
      mediaUrlConfig: { cdnUrl: 'https://cdn.genfeed.ai' },
    } as unknown as ConfigService;
    const interceptor = new MediaDeliveryResponseInterceptor(issuer, config);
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
