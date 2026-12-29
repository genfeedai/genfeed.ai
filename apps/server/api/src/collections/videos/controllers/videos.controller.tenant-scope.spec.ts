import { VideosController } from '@api/collections/videos/controllers/videos.controller';
import { VideosQueryDto } from '@api/collections/videos/dto/videos-query.dto';
import type { CacheOptions } from '@api/shared/interfaces/cache/cache.interfaces';
import {
  adminUser,
  emptyPage,
  fieldValues,
  memberUser,
  sessionBrandId,
  sessionOrganizationId,
  targetBrandId,
  targetOrganizationId,
  tenantReadQuery,
  tenantReadRequest,
} from '@api-test/helpers/tenant-read.fixture';
import { ForbiddenException } from '@nestjs/common';

describe('VideosController tenant reads (#6176)', () => {
  function setup() {
    const mock = vi.fn().mockResolvedValue(emptyPage());
    const controller = Object.create(
      VideosController.prototype,
    ) as VideosController;
    Object.assign(controller, {
      videosService: { findAll: mock },
      loggerService: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    return { controller, mock };
  }

  it('uses the target organization for a verified superadmin override', async () => {
    const { controller, mock } = setup();
    const user = adminUser;
    const query = tenantReadQuery(VideosQueryDto, {
      organizationId: targetOrganizationId,
    });
    const request = tenantReadRequest(user, query);
    await controller.findAll(request, user, query);
    const read = mock.mock.calls[0]?.[0];
    expect(fieldValues(read, 'organizationId')).toContain(targetOrganizationId);
    expect(fieldValues(read, 'organizationId')).not.toContain(
      sessionOrganizationId,
    );
    expect(fieldValues(read, 'isDeleted')).not.toContain(true);
    expect(fieldValues(read, 'brandId')).not.toContain(sessionBrandId);
  });

  it('rejects a member foreign organization before reading', async () => {
    const { controller, mock } = setup();
    const user = memberUser;
    const query = tenantReadQuery(VideosQueryDto, {
      organizationId: targetOrganizationId,
    });
    const request = tenantReadRequest(user, query);
    await expect(controller.findAll(request, user, query)).rejects.toThrow(
      ForbiddenException,
    );
    expect(mock).not.toHaveBeenCalled();
  });

  it('keeps the session organization for a member without an override', async () => {
    const { controller, mock } = setup();
    const user = memberUser;
    const query = tenantReadQuery(VideosQueryDto, {});
    const request = tenantReadRequest(user);
    await controller.findAll(request, user, query);
    expect(fieldValues(mock.mock.calls[0]?.[0], 'organizationId')).toContain(
      sessionOrganizationId,
    );
    expect(
      fieldValues(mock.mock.calls[0]?.[0], 'organizationId'),
    ).not.toContain(targetOrganizationId);
    expect(fieldValues(mock.mock.calls[0]?.[0], 'isDeleted')).not.toContain(
      true,
    );
  });

  it('scopes latest reads to the target org without the session brand', async () => {
    const { controller, mock } = setup();
    await controller.findAll(
      tenantReadRequest(adminUser),
      adminUser,
      tenantReadQuery(VideosQueryDto, {
        latest: true,
        organizationId: targetOrganizationId,
      }),
    );
    expect(fieldValues(mock.mock.calls[0]?.[0], 'organizationId')).toContain(
      targetOrganizationId,
    );
    expect(
      fieldValues(mock.mock.calls[0]?.[0], 'organizationId'),
    ).not.toContain(sessionOrganizationId);
    expect(fieldValues(mock.mock.calls[0]?.[0], 'brandId')).not.toContain(
      sessionBrandId,
    );
    expect(fieldValues(mock.mock.calls[0]?.[0], 'userId')).toEqual([]);
  });

  it('uses an explicit target brand for latest reads', async () => {
    const { controller, mock } = setup();
    await controller.findAll(
      tenantReadRequest(adminUser),
      adminUser,
      tenantReadQuery(VideosQueryDto, {
        latest: true,
        organizationId: targetOrganizationId,
        brandId: targetBrandId,
      }),
    );
    expect(fieldValues(mock.mock.calls[0]?.[0], 'brandId')).toContain(
      targetBrandId,
    );
  });

  it('separates cached reads by the effective organization', () => {
    const config = Reflect.getMetadata(
      'cache',
      VideosController.prototype.findAll,
    );
    const first = config.keyGenerator(tenantReadRequest(adminUser));
    const second = config.keyGenerator(
      tenantReadRequest(adminUser, { organizationId: targetOrganizationId }),
    );
    const switched = config.keyGenerator(
      tenantReadRequest({ ...adminUser, organizationId: targetOrganizationId }),
    );
    expect(second).toContain(targetOrganizationId);
    expect(switched).toContain(targetOrganizationId);
    expect(second).not.toBe(first);
    expect(switched).not.toBe(first);
  });
  it.each([adminUser, memberUser])(
    'keeps caller ownership for latest reads in the session organization',
    async (user) => {
      const { controller, mock } = setup();
      const query = tenantReadQuery(VideosQueryDto, {
        latest: true,
        organizationId: sessionOrganizationId,
      });
      await controller.findAll(tenantReadRequest(user, query), user, query);
      expect(fieldValues(mock.mock.calls[0]?.[0], 'userId')).toContain(
        user.userId,
      );
    },
  );
});

describe('videos.controller.findAll cache authorization scope', () => {
  const config: CacheOptions = Reflect.getMetadata(
    'cache',
    VideosController.prototype.findAll,
  );

  it('separates members with different session brands and the same query', () => {
    const query = { brandId: sessionBrandId };
    const first = config.keyGenerator?.(tenantReadRequest(memberUser, query));
    const second = config.keyGenerator?.(
      tenantReadRequest(
        {
          ...memberUser,
          id: 'another-member',
          userId: 'another-member',
          brandId: targetBrandId,
        },
        query,
      ),
    );
    const switched = config.keyGenerator?.(
      tenantReadRequest({ ...memberUser, brandId: targetBrandId }, query),
    );
    expect(first).toContain(sessionBrandId);
    expect(second).not.toBe(first);
    expect(switched).not.toBe(first);
  });

  it('separates session organizations under the same effective organization', () => {
    const query = {
      organizationId: targetOrganizationId,
      brandId: targetBrandId,
    };
    const first = config.keyGenerator?.(tenantReadRequest(adminUser, query));
    const second = config.keyGenerator?.(
      tenantReadRequest(
        { ...adminUser, organizationId: targetOrganizationId },
        query,
      ),
    );
    expect(first).toContain(targetOrganizationId);
    expect(second).not.toBe(first);
  });

  it('separates callers within the same session scope', () => {
    const query = { brandId: sessionBrandId };
    const first = config.keyGenerator?.(tenantReadRequest(memberUser, query));
    const second = config.keyGenerator?.(
      tenantReadRequest(
        { ...memberUser, id: 'another-member', userId: 'another-member' },
        query,
      ),
    );
    expect(first).toContain(memberUser.id);
    expect(second).not.toBe(first);
  });
});

describe('video records read with a brand-limited key', () => {
  const ownVideo = {
    brandId: sessionBrandId,
    category: 'VIDEO',
    id: 'own-video',
    isDeleted: false,
    organizationId: sessionOrganizationId,
  };
  const otherBrandVideo = {
    ...ownVideo,
    brandId: targetBrandId,
    id: 'other-brand-video',
  };
  const limitedKey = { ...memberUser, allowedBrandIds: [sessionBrandId] };

  type VideoWhere = { brandId?: { in: string[] }; id: string };

  function setup() {
    const find = (where: VideoWhere) =>
      [ownVideo, otherBrandVideo].find(
        (video) =>
          video.id === where.id &&
          (!where.brandId || where.brandId.in.includes(video.brandId)),
      ) ?? null;
    const deletedIds: string[] = [];
    const controller = Object.create(
      VideosController.prototype,
    ) as VideosController;
    Object.assign(controller, {
      constructorName: 'VideosController',
      loggerService: { error: vi.fn(), log: vi.fn(), warn: vi.fn() },
      metadataService: { removeByIngredient: vi.fn() },
      videosService: {
        findAll: async ({ where }: { where: VideoWhere }) => ({
          docs: [find(where)].filter(Boolean),
        }),
        findOne: async (where: VideoWhere) => find(where),
        softDeleteOneScoped: async ({ id }: { id: string }) => {
          deletedIds.push(id);
          return { id };
        },
      },
      votesService: { findOneSelect: async () => null },
    });
    return { controller, deletedIds };
  }

  it('returns a video of an allowed brand and hides one of another brand', async () => {
    const { controller } = setup();
    const request = tenantReadRequest(limitedKey);

    await expect(
      controller.findOne(request, ownVideo.id, limitedKey),
    ).resolves.toMatchObject({ data: { id: ownVideo.id } });
    await expect(
      controller.findOne(request, otherBrandVideo.id, limitedKey),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('keeps every brand of the organization readable without a brand limit', async () => {
    const { controller } = setup();

    await expect(
      controller.findOne(
        tenantReadRequest(memberUser),
        otherBrandVideo.id,
        memberUser,
      ),
    ).resolves.toMatchObject({ data: { id: otherBrandVideo.id } });
  });

  it('hides the thumbnail of a video of another brand', async () => {
    const { controller } = setup();

    await expect(
      controller.getThumbnail(
        otherBrandVideo.id,
        limitedKey,
        {} as Parameters<VideosController['getThumbnail']>[2],
      ),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('deletes only videos of an allowed brand', async () => {
    const { controller, deletedIds } = setup();
    const request = tenantReadRequest(limitedKey);

    await expect(
      controller.remove(request, otherBrandVideo.id, limitedKey),
    ).rejects.toMatchObject({ status: 404 });
    expect(deletedIds).toEqual([]);

    await controller.remove(request, ownVideo.id, limitedKey);
    expect(deletedIds).toEqual([ownVideo.id]);
  });

  it('never answers a limited key from the cached read of another caller', () => {
    const config: CacheOptions = Reflect.getMetadata(
      'cache',
      VideosController.prototype.findOne,
    );
    const key = (user: object) =>
      config.keyGenerator?.(
        tenantReadRequest({
          ...memberUser,
          ...user,
        }),
      );
    const apiKey = { apiKeyId: 'key-1', isApiKey: true, scopes: [] };
    const limited = key({ ...apiKey, allowedBrandIds: [sessionBrandId] });

    expect(limited).not.toBe(key({}));
    expect(limited).not.toBe(
      key({ ...apiKey, allowedBrandIds: [sessionBrandId, targetBrandId] }),
    );
  });
});
