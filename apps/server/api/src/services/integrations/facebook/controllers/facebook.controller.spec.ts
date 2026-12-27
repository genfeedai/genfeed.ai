import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { FacebookController } from '@api/services/integrations/facebook/controllers/facebook.controller';
import { FacebookService } from '@api/services/integrations/facebook/services/facebook.service';
import { FacebookInboxService } from '@api/services/integrations/facebook/services/facebook-inbox.service';
import { FacebookPageConnectionService } from '@api/services/integrations/facebook/services/facebook-page-connection.service';
import {
  CredentialPlatform,
  FacebookOAuthVerifyErrorCode,
} from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { HttpException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

describe('FacebookController', () => {
  let controller: FacebookController;

  const mockUser: User = {
    brandId: testId('brand'),
    organizationId: testId('org'),
    userId: testId('user'),
  } as unknown as User;

  const mockFacebookService = {
    exchangeAuthCodeForAccessToken: vi.fn(),
    generateAuthUrl: vi.fn(),
    getGrantedPermissions: vi.fn(),
    getUserProfile: vi.fn(),
    listManagedPages: vi.fn().mockResolvedValue([]),
  };

  const mockCredentialsService = {
    beginOAuthForBrand: vi.fn().mockResolvedValue({
      credential: { id: 'test-object-id' },
      state: 'opaque-oauth-state',
    }),
    claimPendingOAuthCredential: vi.fn().mockResolvedValue({
      id: 'test-object-id',
      externalId: undefined,
      organizationId: 'test-object-id',
      platform: CredentialPlatform.FACEBOOK,
    }),
    connectAccount: vi.fn(),
    connectWithoutAccount: vi.fn().mockResolvedValue({ id: 'cred-1' }),
    createPendingForBrand: vi.fn(),
    findConnectedAccounts: vi.fn().mockResolvedValue([]),
    mergeWarmupSignals: vi.fn(),
    patch: vi.fn().mockResolvedValue({ id: 'cred-1' }),
    patchAll: vi.fn().mockResolvedValue({ modifiedCount: 1 }),
    remove: vi.fn(),
    updateExternalProfile: vi.fn().mockResolvedValue({ id: 'cred-1' }),
    findOne: vi.fn().mockResolvedValue(null),
  };

  const mockFacebookInboxService = {
    ensureWebhookSubscription: vi.fn().mockResolvedValue(undefined),
  };

  const mockBrandsService = {
    findOne: vi.fn().mockResolvedValue({
      id: 'test-object-id',
      organizationId: 'test-object-id',
      userId: 'test-object-id',
    }),
  };

  const mockLoggerService = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [FacebookController],
      providers: [
        FacebookPageConnectionService,
        {
          provide: FacebookInboxService,
          useValue: mockFacebookInboxService,
        },
        {
          provide: BrandsService,
          useValue: mockBrandsService,
        },
        {
          provide: CredentialsService,
          useValue: mockCredentialsService,
        },
        {
          provide: FacebookService,
          useValue: mockFacebookService,
        },
        {
          provide: LoggerService,
          useValue: mockLoggerService,
        },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<FacebookController>(FacebookController);
  });

  afterEach(() => {
    vi.clearAllMocks();
    mockFacebookService.listManagedPages.mockResolvedValue([]);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('verify', () => {
    it('persists a verified facebook credential', async () => {
      mockFacebookService.exchangeAuthCodeForAccessToken.mockResolvedValue({
        accessToken: 'facebook-token',
        expiresIn: 3600,
      });
      mockFacebookService.getUserProfile.mockResolvedValue({
        email: 'person@example.com',
        id: 'fb-user-1',
        name: 'Person',
        picture: { data: { url: 'https://facebook.example/avatar.jpg' } },
      });
      mockFacebookService.getGrantedPermissions.mockResolvedValue([
        'ads_management',
        'ads_read',
      ]);

      const result = await controller.verify({} as never, mockUser, {
        code: 'auth-code',
        state: 'opaque-oauth-state',
      });

      expect(
        mockCredentialsService.claimPendingOAuthCredential,
      ).toHaveBeenCalledWith(
        'opaque-oauth-state',
        CredentialPlatform.FACEBOOK,
        expect.objectContaining({
          organizationId: mockUser.organizationId,
          userId: mockUser.userId,
        }),
      );
      expect(mockCredentialsService.connectWithoutAccount).toHaveBeenCalledWith(
        'test-object-id',
        'test-object-id',
        expect.objectContaining({ id: 'fb-user-1', name: 'Person' }),
        expect.objectContaining({
          grantedScopes: ['ads_management', 'ads_read'],
          grantedScopesCapturedAt: expect.any(Date),
        }),
      );
      expect(result).toMatchObject({ data: { type: 'credential' } });
    });

    it('connects the only managed Page as the channel', async () => {
      mockFacebookService.exchangeAuthCodeForAccessToken.mockResolvedValue({
        accessToken: 'facebook-token',
        expiresIn: 3600,
      });
      mockFacebookService.getUserProfile.mockResolvedValue({
        id: 'fb-user-1',
        name: 'Person',
      });
      mockFacebookService.getGrantedPermissions.mockResolvedValue([
        'pages_manage_posts',
      ]);
      mockFacebookService.listManagedPages.mockResolvedValue([
        {
          id: '111',
          name: 'Acme Page',
          picture: 'https://facebook.example/page.jpg',
        },
      ]);
      mockCredentialsService.patch.mockResolvedValueOnce({
        id: 'cred-1',
        organizationId: 'test-object-id',
        platform: CredentialPlatform.FACEBOOK,
      });
      mockCredentialsService.connectAccount.mockResolvedValue({
        externalId: '111',
        id: 'cred-1',
        isConnected: true,
        platform: CredentialPlatform.FACEBOOK,
      });

      const result = await controller.verify({} as never, mockUser, {
        code: 'auth-code',
        state: 'opaque-oauth-state',
      });

      expect(mockCredentialsService.connectAccount).toHaveBeenCalledWith(
        'cred-1',
        'test-object-id',
        {
          avatarUrl: 'https://facebook.example/page.jpg',
          handle: undefined,
          id: '111',
          name: 'Acme Page',
        },
      );
      expect(result).toMatchObject({
        data: { attributes: { externalId: '111' } },
      });
    });

    it('keeps the connected Page when its webhook subscription fails', async () => {
      mockFacebookService.exchangeAuthCodeForAccessToken.mockResolvedValue({
        accessToken: 'facebook-token',
        expiresIn: 3600,
      });
      mockFacebookService.getUserProfile.mockResolvedValue({
        id: 'fb-user-1',
        name: 'Person',
      });
      mockFacebookService.getGrantedPermissions.mockResolvedValue([
        'pages_manage_posts',
      ]);
      mockFacebookService.listManagedPages.mockResolvedValue([
        { id: '111', name: 'Acme Page' },
      ]);
      mockCredentialsService.patch.mockResolvedValueOnce({
        brandId: 'brand-1',
        id: 'cred-1',
        organizationId: 'test-object-id',
        platform: CredentialPlatform.FACEBOOK,
      });
      mockCredentialsService.connectAccount.mockResolvedValue({
        brandId: 'brand-1',
        externalId: '111',
        id: 'cred-1',
        isConnected: true,
        organizationId: 'test-object-id',
        platform: CredentialPlatform.FACEBOOK,
      });
      mockFacebookInboxService.ensureWebhookSubscription.mockRejectedValueOnce(
        new Error(
          'Reconnect the Meta account and grant pages_manage_metadata.',
        ),
      );

      const result = await controller.verify({} as never, mockUser, {
        code: 'auth-code',
        state: 'opaque-oauth-state',
      });

      expect(result).toMatchObject({
        data: { attributes: { externalId: '111', isConnected: true } },
      });
      expect(
        mockFacebookInboxService.ensureWebhookSubscription,
      ).toHaveBeenCalledWith('test-object-id', 'brand-1', 'cred-1');
    });

    it('leaves the connection pending when several Pages are managed', async () => {
      mockFacebookService.exchangeAuthCodeForAccessToken.mockResolvedValue({
        accessToken: 'facebook-token',
        expiresIn: 3600,
      });
      mockFacebookService.getUserProfile.mockResolvedValue({
        id: 'fb-user-1',
        name: 'Person',
      });
      mockFacebookService.getGrantedPermissions.mockResolvedValue([
        'pages_manage_posts',
      ]);
      mockFacebookService.listManagedPages.mockResolvedValue([
        { id: '111', name: 'Page One' },
        { id: '222', name: 'Page Two' },
      ]);
      mockCredentialsService.patch.mockResolvedValueOnce({
        accessToken: 'encrypted',
        id: 'cred-1',
        isConnected: false,
        platform: CredentialPlatform.FACEBOOK,
      });

      const result = await controller.verify({} as never, mockUser, {
        code: 'auth-code',
        state: 'opaque-oauth-state',
      });

      expect(mockCredentialsService.patch).toHaveBeenCalledWith(
        'test-object-id',
        expect.objectContaining({ isConnected: false }),
      );
      expect(result).toMatchObject({
        data: { attributes: { needsAccountSelection: true } },
      });
    });

    it('refuses the connection when Facebook cannot list the Pages', async () => {
      mockFacebookService.exchangeAuthCodeForAccessToken.mockResolvedValue({
        accessToken: 'facebook-token',
        expiresIn: 3600,
      });
      mockFacebookService.getUserProfile.mockResolvedValue({
        id: 'fb-user-1',
        name: 'Person',
      });
      mockFacebookService.getGrantedPermissions.mockResolvedValue([]);
      mockFacebookService.listManagedPages.mockRejectedValue(
        new Error('Graph unavailable'),
      );

      await expect(
        controller.verify({} as never, mockUser, {
          code: 'auth-code',
          state: 'opaque-oauth-state',
        }),
      ).rejects.toThrow('Facebook could not list your Pages');
    });

    it('keeps the connection when permission capture is temporarily unavailable', async () => {
      mockFacebookService.exchangeAuthCodeForAccessToken.mockResolvedValue({
        accessToken: 'facebook-token',
        expiresIn: 3600,
      });
      mockFacebookService.getUserProfile.mockResolvedValue({
        id: 'fb-user-1',
        name: 'Person',
      });
      mockFacebookService.getGrantedPermissions.mockRejectedValue(
        new Error('Graph permissions unavailable'),
      );

      const verified = await controller.verify({} as never, mockUser, {
        code: 'auth-code',
        state: 'opaque-oauth-state',
      });

      expect(verified).toMatchObject({ data: { type: 'credential' } });

      expect(mockCredentialsService.connectWithoutAccount).toHaveBeenCalledWith(
        'test-object-id',
        'test-object-id',
        expect.objectContaining({ id: 'fb-user-1', name: 'Person' }),
        expect.not.objectContaining({
          grantedScopes: expect.anything(),
          grantedScopesCapturedAt: expect.anything(),
        }),
      );
      expect(mockLoggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('permission capture failed'),
        expect.any(Error),
      );
    });

    it('falls back to the permissions endpoint when the token scope is malformed', async () => {
      mockFacebookService.exchangeAuthCodeForAccessToken.mockResolvedValue({
        accessToken: 'facebook-token',
        expiresIn: 3600,
        scope: '',
      });
      mockFacebookService.getUserProfile.mockResolvedValue({
        id: 'fb-user-1',
        name: 'Person',
      });
      mockFacebookService.getGrantedPermissions.mockResolvedValue([
        'ads_management',
        'ads_read',
      ]);

      const verified = await controller.verify({} as never, mockUser, {
        code: 'auth-code',
        state: 'opaque-oauth-state',
      });

      expect(verified).toMatchObject({ data: { type: 'credential' } });
      expect(mockCredentialsService.connectWithoutAccount).toHaveBeenCalledWith(
        'test-object-id',
        'test-object-id',
        expect.objectContaining({ id: 'fb-user-1', name: 'Person' }),
        expect.objectContaining({
          grantedScopes: ['ads_management', 'ads_read'],
        }),
      );
    });

    it('rejects a callback whose state matches no pending credential', async () => {
      mockCredentialsService.claimPendingOAuthCredential.mockResolvedValueOnce(
        null,
      );
      mockCredentialsService.findOne.mockResolvedValueOnce(null);

      await expect(
        controller.verify({} as never, mockUser, {
          code: 'auth-code',
          state: 'unknown-state',
        }),
      ).rejects.toBeInstanceOf(HttpException);
    });

    it('throws when code or state is missing', async () => {
      await expect(
        controller.verify({} as never, mockUser, { code: 'auth-code' }),
      ).rejects.toBeInstanceOf(HttpException);
    });
  });

  describe('verify when Facebook shares no Page', () => {
    const ADS_SCOPES = ['ads_management', 'ads_read'];
    const POSTING_SCOPES = ['pages_manage_posts', 'pages_show_list'];
    const connectedPage = {
      brandId: 'brand-1',
      externalAvatar: 'https://cdn.example/page.jpg',
      externalId: '111',
      externalName: 'Acme Page',
      id: 'cred-page',
      isConnected: true,
      isDeleted: false,
      organizationId: 'test-object-id',
      platform: CredentialPlatform.FACEBOOK,
      userId: 'user-1',
    };
    const pending = {
      brandId: 'brand-1',
      id: 'cred-pending',
      isConnected: false,
      isDeleted: false,
      organizationId: 'test-object-id',
      platform: CredentialPlatform.FACEBOOK,
      userId: 'user-1',
    };
    const reconnectOf = (credentialId: string) => ({
      ...pending,
      warmupSignals: {
        oauthConnectIntent: { reconnectCredentialId: credentialId },
      },
    });

    /** Stored rows, so a test reads what is left instead of the calls made. */
    let rows: Map<string, Record<string, unknown>>;

    function verifyWith(input: {
      claimed: Record<string, unknown>;
      /** Null: Facebook did not answer the permission request. */
      scopes: string[] | null;
      stored?: Record<string, unknown>[];
    }) {
      rows = new Map(
        [...(input.stored ?? []), input.claimed].map((row) => [
          String(row.id),
          { ...row },
        ]),
      );
      mockCredentialsService.claimPendingOAuthCredential.mockResolvedValueOnce(
        input.claimed,
      );
      if (input.scopes) {
        mockFacebookService.getGrantedPermissions.mockResolvedValue(
          input.scopes,
        );
      } else {
        mockFacebookService.getGrantedPermissions.mockRejectedValue(
          new Error('Graph permissions unavailable'),
        );
      }
      return controller.verify({} as never, mockUser, {
        code: 'auth-code',
        state: 'opaque-oauth-state',
      });
    }

    beforeEach(() => {
      const write = (id: string, update: Record<string, unknown>) => {
        const row = { ...rows.get(id), ...update };
        rows.set(id, row);
        return row;
      };
      mockFacebookService.exchangeAuthCodeForAccessToken.mockResolvedValue({
        accessToken: 'new-token',
        expiresIn: 3600,
      });
      mockFacebookService.getUserProfile.mockResolvedValue({
        id: 'fb-user-1',
        name: 'Person',
        picture: { data: { url: 'https://facebook.example/person.jpg' } },
      });
      mockCredentialsService.findOne.mockImplementation(
        async (where: Record<string, unknown>) =>
          [...rows.values()].find((row) =>
            Object.entries(where).every(([key, value]) => {
              if (key !== 'warmupSignals') {
                return (row[key] ?? null) === (value ?? null);
              }
              const { equals, path } = value as {
                equals: string;
                path: [string];
              };
              const signals = row.warmupSignals as
                | Record<string, unknown>
                | undefined;
              return signals?.[path[0]] === equals;
            }),
          ) ?? null,
      );
      mockCredentialsService.patch.mockImplementation(
        async (id: string, update: Record<string, unknown>) =>
          write(id, update),
      );
      mockCredentialsService.mergeWarmupSignals.mockImplementation(
        async (
          id: string,
          _organizationId: string,
          signals: Record<string, unknown>,
        ) => {
          write(id, {
            warmupSignals: {
              ...(rows.get(id)?.warmupSignals as object | undefined),
              ...signals,
            },
          });
        },
      );
      mockCredentialsService.connectWithoutAccount.mockImplementation(
        async (
          id: string,
          _organizationId: string,
          person: { id: string; name: string },
          connection: Record<string, unknown>,
        ) =>
          write(id, {
            ...connection,
            externalId: null,
            externalName: person.name,
            isConnected: true,
          }),
      );
      mockCredentialsService.patchAll.mockImplementation(
        async (
          where: Record<string, unknown>,
          update: Record<string, unknown>,
        ) => {
          write(String(where.id), update);
          return { modifiedCount: 1 };
        },
      );
      mockCredentialsService.remove.mockImplementation(async (id: string) => {
        rows.delete(id);
      });
      mockCredentialsService.updateExternalProfile.mockImplementation(
        async (
          id: string,
          _organizationId: string,
          profile: { avatarUrl?: string; id: string; name: string },
        ) =>
          write(id, {
            externalAvatar: profile.avatarUrl,
            externalId: profile.id,
            externalName: profile.name,
          }),
      );
    });

    afterEach(() => {
      mockCredentialsService.findOne.mockReset().mockResolvedValue(null);
      mockCredentialsService.patch
        .mockReset()
        .mockResolvedValue({ id: 'cred-1' });
      mockCredentialsService.connectWithoutAccount
        .mockReset()
        .mockResolvedValue({ id: 'cred-1' });
      mockCredentialsService.mergeWarmupSignals.mockReset();
      mockCredentialsService.updateExternalProfile.mockReset();
    });

    it('refuses a new connection that cannot read ads either', async () => {
      await expect(
        verifyWith({ claimed: pending, scopes: POSTING_SCOPES }),
      ).rejects.toMatchObject({
        response: { code: FacebookOAuthVerifyErrorCode.PAGE_NOT_SHARED },
      });

      expect(rows.get('cred-pending')).toMatchObject({ isConnected: false });
      expect(rows.get('cred-pending')?.externalId).toBeUndefined();
      expect(rows.get('cred-pending')?.accessToken).toBeUndefined();
    });

    it('keeps a new connection that can read ads, bound to no Page', async () => {
      await verifyWith({ claimed: pending, scopes: ADS_SCOPES });

      expect(rows.get('cred-pending')).toMatchObject({
        accessToken: 'new-token',
        externalId: null,
        externalName: 'Person',
        isConnected: true,
      });
    });

    it('keeps a new connection for ads when the permissions could not be read', async () => {
      await verifyWith({ claimed: pending, scopes: null });
      expect(rows.get('cred-pending')?.isConnected).toBe(true);
    });

    it('leaves a connected Page untouched when a reconnect shares no Page', async () => {
      await expect(
        verifyWith({
          claimed: reconnectOf('cred-page'),
          scopes: ADS_SCOPES,
          stored: [connectedPage],
        }),
      ).rejects.toMatchObject({
        response: {
          code: FacebookOAuthVerifyErrorCode.PAGE_NOT_SHARED_ON_RECONNECT,
        },
      });

      expect(rows.get('cred-page')).toEqual(connectedPage);
      expect(rows.get('cred-pending')?.isConnected).toBe(false);
    });

    it('keeps the name, picture and token of a lapsed Page when a reconnect shares no Page', async () => {
      const lapsedPage = {
        ...connectedPage,
        accessToken: 'stored-token',
        isConnected: false,
      };

      await expect(
        verifyWith({ claimed: lapsedPage, scopes: ADS_SCOPES }),
      ).rejects.toMatchObject({
        response: {
          code: FacebookOAuthVerifyErrorCode.PAGE_NOT_SHARED_ON_RECONNECT,
        },
      });

      expect(rows.get('cred-page')).toMatchObject(lapsedPage);
    });

    it.each([
      { externalId: null, name: 'an ads-only connection' },
      {
        externalId: 'fb-user-1',
        name: 'an older connection saved under the person',
      },
    ])('renews $name in place on reconnect', async ({ externalId }) => {
      await verifyWith({
        claimed: reconnectOf('cred-ads'),
        scopes: ADS_SCOPES,
        stored: [
          {
            ...connectedPage,
            externalId,
            externalName: 'Person',
            id: 'cred-ads',
          },
        ],
      });

      expect([...rows.keys()]).toEqual(['cred-ads']);
      expect(rows.get('cred-ads')).toMatchObject({
        accessToken: 'new-token',
        externalId: null,
        isConnected: true,
      });
    });

    it('does not add the same ads login twice when the person tries again', async () => {
      await verifyWith({ claimed: pending, scopes: ADS_SCOPES });
      const first = rows.get('cred-pending') ?? {};

      await verifyWith({
        claimed: { ...pending, id: 'cred-again' },
        scopes: ADS_SCOPES,
        // A new display name is still the same person.
        stored: [{ ...first, externalName: 'Former Name' }],
      });

      expect([...rows.keys()]).toEqual(['cred-pending']);
      expect(rows.get('cred-pending')?.externalName).toBe('Person');
    });

    it('keeps both ads logins of two people with the same name', async () => {
      await verifyWith({ claimed: pending, scopes: ADS_SCOPES });
      const first = { ...rows.get('cred-pending'), accessToken: 'first-token' };

      mockFacebookService.getUserProfile.mockResolvedValue({
        id: 'fb-user-2',
        name: 'Person',
      });
      await verifyWith({
        claimed: { ...pending, id: 'cred-second' },
        scopes: ADS_SCOPES,
        stored: [first],
      });

      expect(rows.get('cred-pending')).toEqual(first);
      expect(rows.get('cred-second')).toMatchObject({
        accessToken: 'new-token',
        externalId: null,
        externalName: 'Person',
        isConnected: true,
      });
    });
  });

  describe('Page selection for a pending connection', () => {
    const pendingCredential = {
      accessToken: EncryptionUtil.encrypt('user-token'),
      accessTokenExpiry: new Date('2026-12-01T00:00:00.000Z'),
      brandId: 'brand-1',
      grantedScopes: ['pages_manage_posts'],
      grantedScopesCapturedAt: new Date('2026-11-23T00:00:00.000Z'),
      id: 'cred-pending',
      isConnected: false,
      organizationId: 'test-object-id',
      platform: CredentialPlatform.FACEBOOK,
      userId: 'user-1',
    };
    const managedPages = [
      {
        id: '111',
        name: 'Page One',
        picture: 'https://facebook.example/1.jpg',
      },
      { id: '222', name: 'Page Two' },
    ];

    it('lists the managed Pages and flags those another credential holds', async () => {
      mockCredentialsService.findOne.mockResolvedValue(pendingCredential);
      mockFacebookService.listManagedPages.mockResolvedValue(managedPages);
      mockCredentialsService.findConnectedAccounts.mockResolvedValue([
        { externalId: '222', id: 'cred-other' },
      ]);

      const result = await controller.listPendingPages(
        mockUser,
        'cred-pending',
      );

      expect(mockFacebookService.listManagedPages).toHaveBeenCalledWith(
        'user-token',
      );
      expect(result.pages).toEqual([
        { ...managedPages[0], isAlreadyConnected: false },
        { ...managedPages[1], isAlreadyConnected: true },
      ]);
    });

    it('refuses to list Pages for a credential that already has one', async () => {
      mockCredentialsService.findOne.mockResolvedValue({
        ...pendingCredential,
        externalId: '111',
        isConnected: true,
      });

      await expect(
        controller.listPendingPages(mockUser, 'cred-pending'),
      ).rejects.toThrow('already connected to a Page');
    });

    it('connects the first Page to the credential and each further Page to its own credential', async () => {
      mockCredentialsService.findOne.mockResolvedValue(pendingCredential);
      mockFacebookService.listManagedPages.mockResolvedValue(managedPages);
      mockCredentialsService.connectAccount
        .mockResolvedValueOnce({
          externalId: '111',
          id: 'cred-pending',
          isConnected: true,
          platform: CredentialPlatform.FACEBOOK,
        })
        .mockResolvedValueOnce({
          externalId: '222',
          id: 'cred-sibling',
          isConnected: true,
          platform: CredentialPlatform.FACEBOOK,
        });
      mockCredentialsService.createPendingForBrand.mockResolvedValue({
        id: 'cred-sibling',
      });

      const result = await controller.selectPages(
        {} as never,
        mockUser,
        'cred-pending',
        { pageIds: ['111', '222'] },
      );

      expect(
        (result as { data: Array<{ attributes: { externalId: string } }> }).data
          .map((credential) => credential.attributes.externalId)
          .sort(),
      ).toEqual(['111', '222']);
      // The sibling carries a copy of the one Facebook grant, so it can be
      // disconnected on its own.
      expect(mockCredentialsService.connectAccount).toHaveBeenLastCalledWith(
        'cred-sibling',
        'test-object-id',
        {
          avatarUrl: undefined,
          handle: undefined,
          id: '222',
          name: 'Page Two',
        },
        expect.objectContaining({
          accessToken: 'user-token',
          grantedScopes: ['pages_manage_posts'],
        }),
      );
    });

    it('rejects a Page the Facebook account does not manage', async () => {
      mockCredentialsService.findOne.mockResolvedValue(pendingCredential);
      mockFacebookService.listManagedPages.mockResolvedValue(managedPages);

      await expect(
        controller.selectPages({} as never, mockUser, 'cred-pending', {
          pageIds: ['999'],
        }),
      ).rejects.toThrow('not available to this Facebook account');
    });
  });
});
