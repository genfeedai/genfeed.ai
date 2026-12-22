import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';

vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: {
    decrypt: vi.fn((value: string) => value),
    encrypt: vi.fn((value: string) => value),
  },
}));

import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';

/** Brands the signed-in caller can see; anything else reads as not found. */
const brandAccess = vi.hoisted(() => ({ visible: new Set<string>() }));
vi.mock('@api/collections/brands/controllers/brand-access.helpers', () => ({
  verifyBrandAccess: async (_brands: unknown, brandId: string) => {
    if (!brandAccess.visible.has(brandId)) {
      throw new HttpException('Brand not found', HttpStatus.NOT_FOUND);
    }
    return { id: brandId };
  },
}));

import type { BrandsService } from '@api/collections/brands/services/brands.service';
import { CredentialsController } from '@api/collections/credentials/controllers/credentials.controller';
import { CredentialRefreshRejectedException } from '@api/collections/credentials/credential-refresh-rejected.exception';
import { CredentialRefresherRegistry } from '@api/collections/credentials/services/credential-refresher.registry';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import type { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { FacebookService } from '@api/services/integrations/facebook/services/facebook.service';
import { FanvueService } from '@api/services/integrations/fanvue/services/fanvue.service';
import { GoogleAdsService } from '@api/services/integrations/google-ads/services/google-ads.service';
import { GoogleBusinessService } from '@api/services/integrations/google-business/services/google-business.service';
import { GoogleSearchConsoleService } from '@api/services/integrations/google-search-console/services/google-search-console.service';
import { InstagramService } from '@api/services/integrations/instagram/services/instagram.service';
import { LinkedInService } from '@api/services/integrations/linkedin/services/linkedin.service';
import { PinterestService } from '@api/services/integrations/pinterest/services/pinterest.service';
import { RedditService } from '@api/services/integrations/reddit/services/reddit.service';
import { SnapchatService } from '@api/services/integrations/snapchat/services/snapchat.service';
import { ThreadsService } from '@api/services/integrations/threads/services/threads.service';
import { TiktokService } from '@api/services/integrations/tiktok/services/tiktok.service';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { YoutubeService } from '@api/services/integrations/youtube/services/youtube.service';
import { CredentialPlatform, MemberRole } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { ForbiddenException, HttpException, HttpStatus } from '@nestjs/common';

describe('CredentialsController', () => {
  let controller: CredentialsController;
  let credentialsService: Record<string, ReturnType<typeof vi.fn>>;
  let instagramService: Record<string, ReturnType<typeof vi.fn>>;

  const userId = testId('user');
  const orgId = testId('org');
  const credId = testId('cred');
  const brandEntityId = testId('brand');

  const mockUser = {
    id: 'authProvider_user_123',
    organizationId: orgId,
    userId: userId,
  } as never;

  const mockRequest = {
    get: vi.fn().mockReturnValue('localhost'),
    headers: {},
    path: '/credentials',
    protocol: 'https',
  } as never;

  /** The caller's live membership role, as the roles guard would read it. */
  let memberRole: MemberRole;
  const roles = {
    assertRoles: async (_request: unknown, required: string[]) => {
      if (!required.includes(memberRole)) {
        throw new ForbiddenException();
      }
      return true;
    },
  } as unknown as RolesGuard;

  const createMockPlatformService = () => ({
    refreshToken: vi.fn().mockResolvedValue({}),
  });

  /** The real registry over mocked providers, with Twitter's refresh swappable. */
  const buildRefresherRegistry = (
    twitter: {
      refreshToken: () => Promise<unknown>;
    } = createMockPlatformService(),
  ) =>
    new CredentialRefresherRegistry(
      createMockPlatformService() as unknown as FacebookService,
      createMockPlatformService() as unknown as FanvueService,
      createMockPlatformService() as unknown as GoogleAdsService,
      createMockPlatformService() as unknown as GoogleBusinessService,
      createMockPlatformService() as unknown as GoogleSearchConsoleService,
      createMockPlatformService() as unknown as InstagramService,
      createMockPlatformService() as unknown as LinkedInService,
      createMockPlatformService() as unknown as PinterestService,
      createMockPlatformService() as unknown as RedditService,
      createMockPlatformService() as unknown as SnapchatService,
      createMockPlatformService() as unknown as ThreadsService,
      createMockPlatformService() as unknown as TiktokService,
      twitter as unknown as TwitterService,
      createMockPlatformService() as unknown as YoutubeService,
    );

  beforeEach(() => {
    memberRole = MemberRole.OWNER;
    brandAccess.visible = new Set([brandEntityId]);
    const findOne = vi.fn();
    credentialsService = {
      create: vi.fn(),
      find: vi.fn().mockResolvedValue([]),
      findAll: vi.fn().mockResolvedValue({ docs: [], totalDocs: 0 }),
      findConnectedAccounts: vi.fn().mockResolvedValue([]),
      findOne,
      findOneSelect: delegateFindOneSelect(),
      patch: vi.fn(),
      patchIfUnchanged: vi.fn().mockResolvedValue(true),
      remove: vi.fn(),
      resolveBrandAccount: vi.fn((options: { credentialId?: string | null }) =>
        findOne(options),
      ),
      createAndAttachTag: vi.fn(),
      updateExternalProfile: vi.fn(),
    };
    instagramService = {
      ...createMockPlatformService(),
      listAuthorizedInstagramAccounts: vi.fn().mockResolvedValue([]),
    };

    controller = new CredentialsController(
      credentialsService as unknown as CredentialsService,
      instagramService as unknown as InstagramService,
      buildRefresherRegistry(),
      {} as BrandsService,
      roles,
    );
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('findAll', () => {
    it('should return credentials for the current user', async () => {
      credentialsService.findAll.mockResolvedValue({
        docs: [{ id: credId }],
        totalDocs: 1,
      });

      const result = await controller.findAll(
        {} as never,
        mockRequest,
        mockUser,
      );

      expect(credentialsService.findAll).toHaveBeenCalled();
      expect(result).toBeDefined();
    });
  });

  describe('findOne', () => {
    it('should return a credential when found', async () => {
      credentialsService.findOne.mockResolvedValue({
        id: credId,
      });

      const result = await controller.findOne(mockRequest, credId);

      expect(result).toBeDefined();
    });

    it('should throw when credential not found', async () => {
      credentialsService.findOne.mockResolvedValue(null);
      const missingId = testId('missing');

      await expect(controller.findOne(mockRequest, missingId)).rejects.toThrow(
        HttpException,
      );
    });
  });

  describe('YouTube stays in the Genfeed app', () => {
    const youtubeCredential = { id: credId, platform: 'YOUTUBE' };

    it.each(OUTSIDE_CALLERS)(
      'leaves YouTube channels out of the list for %s',
      async (_name, origin) => {
        await runWithActionOrigin(origin, () =>
          controller.findAll({} as never, mockRequest, mockUser),
        );

        expect(credentialsService.findAll).toHaveBeenCalledWith(
          {
            orderBy: expect.anything(),
            where: expect.objectContaining({
              platform: { not: 'YOUTUBE' },
            }),
          },
          expect.anything(),
        );
      },
    );

    it.each(IN_APP_CALLERS)(
      'still lists YouTube channels for %s',
      async (_name, origin) => {
        await runWithActionOrigin(origin, () =>
          controller.findAll({} as never, mockRequest, mockUser),
        );

        const [aggregate] = credentialsService.findAll.mock.calls[0] as [
          { where: Record<string, unknown> },
        ];
        expect(aggregate.where).not.toHaveProperty('platform');
      },
    );

    it.each(OUTSIDE_CALLERS)(
      'still reaches a channel of another platform for %s',
      async (_name, origin) => {
        credentialsService.findOne.mockResolvedValue({
          id: credId,
          platform: 'TWITTER',
        });

        await expect(
          runWithActionOrigin(origin, () =>
            controller.findOne(mockRequest, credId),
          ),
        ).resolves.toBeDefined();
      },
    );

    it.each(IN_APP_CALLERS)(
      'still opens a YouTube channel for %s',
      async (_name, origin) => {
        credentialsService.findOne.mockResolvedValue(youtubeCredential);

        await expect(
          runWithActionOrigin(origin, () =>
            controller.findOne(mockRequest, credId),
          ),
        ).resolves.toBeDefined();
      },
    );
  });

  describe('findAllInstagramPages', () => {
    it("lists accounts with this credential's own token, not the brand's default account", async () => {
      credentialsService.findOne.mockResolvedValue({
        accessToken: 'encrypted-token',
        brandId: brandEntityId,
        externalBusinessId: 'business-1',
        id: credId,
      });
      instagramService.listAuthorizedInstagramAccounts.mockResolvedValue([
        {
          id: 'ig-1',
          image: 'https://cdn.example.com/1.jpg',
          label: 'One',
          username: 'one',
        },
      ]);

      await controller.findAllInstagramPages(mockRequest, mockUser, credId);

      expect(
        instagramService.listAuthorizedInstagramAccounts,
      ).toHaveBeenCalledWith('encrypted-token', undefined, 'business-1');
    });

    it('rejects when the credential has no access token', async () => {
      credentialsService.findOne.mockResolvedValue({ id: credId });

      await expect(
        controller.findAllInstagramPages(mockRequest, mockUser, credId),
      ).rejects.toThrow(HttpException);
      expect(
        instagramService.listAuthorizedInstagramAccounts,
      ).not.toHaveBeenCalled();
    });
  });

  describe('refreshCredentialToken', () => {
    it('should refresh token for supported platform', async () => {
      credentialsService.findOne
        .mockResolvedValueOnce({
          brandId: brandEntityId,
          id: credId,
          organizationId: orgId,
          platform: CredentialPlatform.TWITTER,
        })
        .mockResolvedValueOnce({
          id: credId,
          platform: CredentialPlatform.TWITTER,
        });

      const result = await controller.refreshCredentialToken(
        mockRequest,
        credId,
        mockUser,
      );

      expect(result).toBeDefined();
    });

    it('refreshes a Prisma SCREAMING twitter credential', async () => {
      credentialsService.findOne
        .mockResolvedValueOnce({
          brandId: brandEntityId,
          id: credId,
          organizationId: orgId,
          platform: 'TWITTER',
        })
        .mockResolvedValueOnce({
          id: credId,
          platform: 'TWITTER',
        });

      const result = await controller.refreshCredentialToken(
        mockRequest,
        credId,
        mockUser,
      );

      expect(result).toBeDefined();
    });

    it.each([CredentialPlatform.THREADS, CredentialPlatform.GOOGLE_BUSINESS])(
      'refreshes a %s credential on request',
      async (platform) => {
        credentialsService.findOne
          .mockResolvedValueOnce({
            brandId: brandEntityId,
            id: credId,
            organizationId: orgId,
            platform,
          })
          .mockResolvedValueOnce({ id: credId, platform });

        await expect(
          controller.refreshCredentialToken(mockRequest, credId, mockUser),
        ).resolves.toBeDefined();
      },
    );

    it('should throw when credential not found for refresh', async () => {
      credentialsService.findOne.mockResolvedValue(null);
      const missingId = testId('missing');

      await expect(
        controller.refreshCredentialToken(mockRequest, missingId, mockUser),
      ).rejects.toThrow(HttpException);
    });

    it('rejects OAuth 1.0a X Ads credentials because their access tokens do not refresh', async () => {
      credentialsService.findOne.mockResolvedValueOnce({
        brandId: brandEntityId,
        id: credId,
        organizationId: orgId,
        platform: CredentialPlatform.X_ADS,
      });

      await expect(
        controller.refreshCredentialToken(mockRequest, credId, mockUser),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });

      expect(credentialsService.patch).not.toHaveBeenCalled();
    });

    const buildTwitterController = (refreshToken: () => Promise<unknown>) =>
      new CredentialsController(
        credentialsService as unknown as CredentialsService,
        instagramService as unknown as InstagramService,
        buildRefresherRegistry({ refreshToken }),
        {} as BrandsService,
        roles,
      );

    const storedTwitterCredential = {
      brandId: brandEntityId,
      id: credId,
      isConnected: true,
      organizationId: orgId,
      platform: CredentialPlatform.TWITTER,
      updatedAt: new Date('2026-12-01T00:00:00Z'),
    };

    it('disconnects the credential when the provider rejects the grant', async () => {
      const failController = buildTwitterController(async () => {
        throw new CredentialRefreshRejectedException('grant revoked');
      });
      credentialsService.findOne.mockResolvedValue(storedTwitterCredential);

      await expect(
        failController.refreshCredentialToken(mockRequest, credId, mockUser),
      ).rejects.toMatchObject({ status: HttpStatus.UNAUTHORIZED });

      expect(credentialsService.patchIfUnchanged).toHaveBeenCalledWith(
        credId,
        orgId,
        expect.any(Date),
        { isConnected: false },
      );
    });

    it('returns a retryable 502 and keeps the account connected on a transient failure', async () => {
      const failController = buildTwitterController(async () => {
        throw new Error('socket hang up');
      });
      credentialsService.findOne.mockResolvedValue(storedTwitterCredential);

      await expect(
        failController.refreshCredentialToken(mockRequest, credId, mockUser),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_GATEWAY });

      expect(credentialsService.patch).not.toHaveBeenCalled();
      expect(credentialsService.patchIfUnchanged).not.toHaveBeenCalled();
    });

    it('asks for a reconnect when the provider already disconnected the account', async () => {
      const failController = buildTwitterController(async () => {
        throw new Error('token refresh failed');
      });
      credentialsService.findOne
        .mockResolvedValueOnce(storedTwitterCredential)
        .mockResolvedValue({ ...storedTwitterCredential, isConnected: false });

      await expect(
        failController.refreshCredentialToken(mockRequest, credId, mockUser),
      ).rejects.toMatchObject({ status: HttpStatus.UNAUTHORIZED });
    });
  });

  describe('update', () => {
    it('should update allowed fields on a credential', async () => {
      credentialsService.findOne.mockResolvedValue({
        id: credId,
      });
      credentialsService.patch.mockResolvedValue({
        id: credId,
        label: 'Updated',
      });

      const result = await controller.update(
        mockRequest,
        credId,
        { label: 'Updated' } as never,
        mockUser,
      );

      expect(credentialsService.patch).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('should throw when credential not found for update', async () => {
      credentialsService.findOne.mockResolvedValue(null);
      const missingId = testId('missing');

      await expect(
        controller.update(
          mockRequest,
          missingId,
          { label: 'X' } as never,
          mockUser,
        ),
      ).rejects.toThrow(HttpException);
    });

    it('never lets a client repoint provider identity through the generic PATCH', async () => {
      // externalId/externalHandle/externalName/externalAvatar are never
      // client-writable here: updateExternalProfile's reconciliation can
      // move a credential's token onto a *different* existing row when a
      // claimed externalId matches one, so a same-org caller could
      // otherwise repoint another account's connection. Every platform
      // resolves and persists that identity itself.
      credentialsService.findOne.mockResolvedValue({ id: credId });

      await controller.update(
        mockRequest,
        credId,
        {
          externalAvatar: 'https://instagram.example/avatar.jpg',
          externalHandle: 'genfeed',
          externalId: 'someone-elses-account-id',
          externalName: 'Genfeed',
        } as never,
        mockUser,
      );

      expect(credentialsService.updateExternalProfile).not.toHaveBeenCalled();
      expect(credentialsService.patch).not.toHaveBeenCalled();
    });

    it('still applies other allowed fields alongside an ignored identity field', async () => {
      credentialsService.findOne.mockResolvedValue({ id: credId });
      credentialsService.patch.mockResolvedValue({
        id: credId,
        label: 'Updated',
      });

      await controller.update(
        mockRequest,
        credId,
        { externalId: 'ignored', label: 'Updated' } as never,
        mockUser,
      );

      expect(credentialsService.patch).toHaveBeenCalledWith(credId, {
        label: 'Updated',
      });
      expect(credentialsService.updateExternalProfile).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('should soft-delete a credential owned by the user', async () => {
      credentialsService.findOne.mockResolvedValue({
        id: credId,
      });
      credentialsService.remove.mockResolvedValue({
        id: credId,
        isDeleted: true,
      });

      const result = await controller.remove(credId, mockUser, mockRequest);

      expect(credentialsService.remove).toHaveBeenCalledWith(credId);
      expect(result).toBeDefined();
    });

    it('should throw when credential not found for deletion', async () => {
      credentialsService.findOne.mockResolvedValue(null);
      const missingId = testId('missing');

      await expect(
        controller.remove(missingId, mockUser, mockRequest),
      ).rejects.toThrow(HttpException);
    });
  });

  describe('createCredentialTag', () => {
    it('creates and attaches a tag inside the authenticated organization', async () => {
      credentialsService.findOne.mockResolvedValue({ id: credId });
      credentialsService.createAndAttachTag.mockResolvedValue({
        id: credId,
        tags: [{ id: 'tag-1', label: 'Creator' }],
      });

      await controller.createCredentialTag(
        mockRequest,
        credId,
        { label: 'Creator' } as never,
        mockUser,
      );

      expect(credentialsService.createAndAttachTag).toHaveBeenCalledWith(
        credId,
        orgId,
        userId,
        { label: 'Creator' },
      );
    });
  });

  describe.each([
    ['disconnecting', () => controller.remove(credId, mockUser, mockRequest)],
    [
      'editing',
      () =>
        controller.update(
          mockRequest,
          credId,
          { label: 'Renamed' } as never,
          mockUser,
        ),
    ],
    [
      'refreshing',
      () => controller.refreshCredentialToken(mockRequest, credId, mockUser),
    ],
    [
      'tagging',
      () =>
        controller.createCredentialTag(
          mockRequest,
          credId,
          { label: 'Creator' } as never,
          mockUser,
        ),
    ],
  ])('%s a connected account', (_action, act) => {
    const changes = () => [
      ...credentialsService.remove.mock.calls,
      ...credentialsService.patch.mock.calls,
      ...credentialsService.createAndAttachTag.mock.calls,
    ];

    beforeEach(() => {
      const stored = {
        brandId: brandEntityId,
        id: credId,
        isConnected: true,
        organizationId: orgId,
        platform: CredentialPlatform.TWITTER,
      };
      credentialsService.findOne.mockResolvedValue(stored);
      credentialsService.patch.mockResolvedValue(stored);
      credentialsService.remove.mockResolvedValue(stored);
      credentialsService.createAndAttachTag.mockResolvedValue(stored);
    });

    it.each([MemberRole.OWNER, MemberRole.ADMIN])(
      'is allowed for the %s role',
      async (role) => {
        memberRole = role;

        await expect(act()).resolves.toBeDefined();
      },
    );

    it.each(
      Object.values(MemberRole).filter(
        (role) => role !== MemberRole.OWNER && role !== MemberRole.ADMIN,
      ),
    )('is refused for the %s role', async (role) => {
      memberRole = role;

      await expect(act()).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
      });
      expect(changes()).toEqual([]);
    });

    it('is refused for an account of a brand the caller cannot see', async () => {
      brandAccess.visible = new Set();

      await expect(act()).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
      });
      expect(changes()).toEqual([]);
    });
  });
});
