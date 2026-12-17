import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import { testId } from '@helpers/testing/test-id.helper';

vi.mock('@api/helpers/utils/auth/auth.util', () => ({
  extractRequestContext: vi.fn(() => ({
    organizationId: 'corg000000000000000000001',
    userId: 'cuser000000000000000000001',
  })),
}));

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { AdsGatewayRequestContextService } from '@api/services/ads-gateway/ads-gateway-request-context.service';
import {
  CredentialPlatform,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import { AdsPlatform } from '@genfeedai/contracts/interfaces';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';

describe('AdsGatewayRequestContextService', () => {
  let service: AdsGatewayRequestContextService;
  let credentialsService: {
    findOne: ReturnType<typeof vi.fn>;
    findOneSelect: ReturnType<typeof vi.fn>;
  };

  const user = {
    id: 'user_authProvider_123',
    organizationId: testId('org'),
    userId: testId('user'),
  } as unknown as User;
  const credentialId = testId('credential');

  beforeEach(() => {
    credentialsService = {
      findOne: vi.fn().mockResolvedValue({ accessToken: 'token-abc' }),
      findOneSelect: delegateFindOneSelect(),
    };
    service = new AdsGatewayRequestContextService(
      credentialsService as unknown as CredentialsService,
    );
  });

  it.each([
    AdsPlatform.META,
    AdsPlatform.GOOGLE,
    AdsPlatform.TIKTOK,
    AdsPlatform.X,
    AdsPlatform.LINKEDIN,
  ])('accepts the supported %s platform', (platform) => {
    expect(service.validatePlatform(platform)).toBe(platform);
  });

  it('rejects unsupported platforms with the existing error', () => {
    expect(() => service.validatePlatform('snapchat')).toThrow(
      new BadRequestException(
        'Invalid platform: snapchat. Must be one of: meta, google, tiktok, x, linkedin',
      ),
    );
    expect(credentialsService.findOne).not.toHaveBeenCalled();
  });

  it.each([
    [AdsPlatform.META, CredentialPlatform.FACEBOOK],
    [AdsPlatform.GOOGLE, CredentialPlatform.GOOGLE_ADS],
    [AdsPlatform.TIKTOK, CredentialPlatform.TIKTOK_ADS],
    [AdsPlatform.X, CredentialPlatform.X_ADS],
    [AdsPlatform.LINKEDIN, CredentialPlatform.LINKEDIN_ADS],
  ] as const)(
    'resolves %s credentials from the connected tenant-scoped provider row',
    async (platform, credentialPlatform) => {
      credentialsService.findOne.mockResolvedValue({
        accessToken: EncryptionUtil.encrypt('access-token'),
        accessTokenSecret:
          platform === AdsPlatform.X
            ? EncryptionUtil.encrypt('access-token-secret')
            : undefined,
      });

      await service.createAdapterContext(user, platform, {
        adAccountId: 'act-123',
        credentialId,
      });

      expect(credentialsService.findOne).toHaveBeenCalledWith({
        id: credentialId,
        isConnected: true,
        isDeleted: false,
        organizationId: 'corg000000000000000000001',
        platform: toPrismaCredentialPlatform(credentialPlatform),
      });
    },
  );

  it('uses the connected Page and brand for Library drafts', async () => {
    const row = {
      accessToken: EncryptionUtil.encrypt('token'),
      grantedScopes: ['ads_management'],
      grantedScopesCapturedAt: new Date(),
    };
    credentialsService.findOne.mockResolvedValue(row);
    await expect(service.metaDraftContext(user, credentialId)).rejects.toThrow(
      'Facebook Page',
    );
    credentialsService.findOne.mockResolvedValue({
      ...row,
      brandId: 'brand',
      externalId: 'page',
    });
    expect(await service.metaDraftContext(user, credentialId)).toMatchObject({
      accessToken: 'token',
      brandId: 'brand',
      pageId: 'page',
    });
  });
  it('requires a captured ads_management grant only for Meta writes', async () => {
    const scope = { adAccountId: 'act_1', credentialId };
    const row = {
      accessToken: EncryptionUtil.encrypt('token'),
      grantedScopes: ['ads_read'],
      grantedScopesCapturedAt: new Date(),
    };
    credentialsService.findOne.mockResolvedValue(row);
    await expect(
      service.createAdapterContext(user, AdsPlatform.META, scope),
    ).resolves.toMatchObject({ accessToken: 'token' });
    await expect(
      service.createAdapterContext(user, AdsPlatform.META, scope, 'write'),
    ).rejects.toMatchObject({
      response: { code: 'META_ADS_MANAGEMENT_REQUIRED' },
    });
    row.grantedScopes.push('ads_management');
    await expect(
      service.createAdapterContext(user, AdsPlatform.META, scope, 'write'),
    ).resolves.toMatchObject({ accessToken: 'token' });
  });

  it('refuses a credential of another organization', async () => {
    const otherOrgCredentialId = testId('credential', 2);
    const rows = [
      {
        accessToken: EncryptionUtil.encrypt('other-org-token'),
        id: otherOrgCredentialId,
        organizationId: 'corg000000000000000000002',
      },
      {
        accessToken: EncryptionUtil.encrypt('own-token'),
        id: credentialId,
        organizationId: 'corg000000000000000000001',
      },
    ];
    credentialsService.findOne.mockImplementation(
      async (where: { id: string; organizationId: string }) =>
        rows.find(
          (row) =>
            row.id === where.id && row.organizationId === where.organizationId,
        ) ?? null,
    );

    await expect(
      service.createAdapterContext(user, AdsPlatform.META, {
        adAccountId: 'act-123',
        credentialId: otherOrgCredentialId,
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      service.metaDraftContext(user, otherOrgCredentialId),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      service.createAdapterContext(user, AdsPlatform.META, {
        adAccountId: 'act-123',
        credentialId,
      }),
    ).resolves.toMatchObject({ accessToken: 'own-token' });
  });

  it('reads TikTok ads with the ads account, never the organic login', async () => {
    const organicCredentialId = testId('credential', 2);
    const rows = [
      {
        accessToken: EncryptionUtil.encrypt('organic-token'),
        externalId: 'organic-profile',
        id: organicCredentialId,
        platform: 'TIKTOK',
      },
      {
        accessToken: EncryptionUtil.encrypt('ads-token'),
        externalId: 'advertiser-1',
        id: credentialId,
        platform: 'TIKTOK_ADS',
      },
    ];
    credentialsService.findOne.mockImplementation(
      async (where: { id: string; platform: string }) =>
        rows.find(
          (row) => row.id === where.id && row.platform === where.platform,
        ) ?? null,
    );
    const read = (id: string) =>
      service.createAdapterContext(user, AdsPlatform.TIKTOK, {
        adAccountId: '',
        credentialId: id,
      });

    await expect(read(organicCredentialId)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(read(credentialId)).resolves.toMatchObject({
      accessToken: 'ads-token',
    });
  });

  it("refuses a brand-limited key another brand's credential", async () => {
    const row = {
      accessToken: EncryptionUtil.encrypt('other-brand-token'),
      brandId: testId('brand', 2),
    };
    credentialsService.findOne.mockImplementation(
      async (where: { brandId?: { in: string[] } }) =>
        where.brandId && !where.brandId.in.includes(row.brandId) ? null : row,
    );
    const scope = { adAccountId: 'act-123', credentialId };

    await expect(
      service.createAdapterContext(
        { ...user, allowedBrandIds: [testId('brand')] } as unknown as User,
        AdsPlatform.META,
        scope,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      service.createAdapterContext(
        { ...user, allowedBrandIds: [row.brandId] } as unknown as User,
        AdsPlatform.META,
        scope,
      ),
    ).resolves.toMatchObject({ accessToken: 'other-brand-token' });
  });

  it('decrypts credentials and returns only the bounded adapter context', async () => {
    credentialsService.findOne.mockResolvedValue({
      accessToken: EncryptionUtil.encrypt('x-access-token'),
      accessTokenSecret: EncryptionUtil.encrypt('x-access-token-secret'),
      developerToken: 'must-not-leak',
      refreshToken: 'must-not-leak',
    });

    const context = await service.createAdapterContext(user, AdsPlatform.X, {
      adAccountId: 'act-123',
      credentialId,
      loginCustomerId: 'login-customer-123',
    });

    expect(context).toEqual({
      accessToken: 'x-access-token',
      accessTokenSecret: 'x-access-token-secret',
      adAccountId: 'act-123',
      brandId: undefined,
      credentialId,
      loginCustomerId: 'login-customer-123',
      organizationId: 'corg000000000000000000001',
    });
  });

  it('reads a manager-linked Google Ads client through its connected manager', async () => {
    credentialsService.findOne.mockResolvedValue({
      accessToken: EncryptionUtil.encrypt('google-access-token'),
      externalParentId: '220-767-1117',
    });

    const context = await service.createAdapterContext(
      user,
      AdsPlatform.GOOGLE,
      { adAccountId: '318-402-9951', credentialId },
    );

    expect(context.loginCustomerId).toBe('220-767-1117');
  });

  it('lets an explicit login customer win over the connected manager', async () => {
    credentialsService.findOne.mockResolvedValue({
      accessToken: EncryptionUtil.encrypt('google-access-token'),
      externalParentId: '220-767-1117',
    });

    const context = await service.createAdapterContext(
      user,
      AdsPlatform.GOOGLE,
      {
        adAccountId: '318-402-9951',
        credentialId,
        loginCustomerId: '999-999-9999',
      },
    );

    expect(context.loginCustomerId).toBe('999-999-9999');
  });

  it.each([
    [null, `Credential ${credentialId} not found or missing access token`],
    [
      { accessToken: null },
      `Credential ${credentialId} not found or missing access token`,
    ],
  ])(
    'rejects missing credential access with the existing error',
    async (row, message) => {
      credentialsService.findOne.mockResolvedValue(row);

      await expect(
        service.createAdapterContext(user, AdsPlatform.META, {
          adAccountId: 'act-123',
          credentialId,
        }),
      ).rejects.toThrow(new UnauthorizedException(message));
    },
  );

  it('requires the OAuth 1.0a token secret for X Ads', async () => {
    credentialsService.findOne.mockResolvedValue({
      accessToken: EncryptionUtil.encrypt('x-access-token'),
      accessTokenSecret: null,
    });

    await expect(
      service.createAdapterContext(user, AdsPlatform.X, {
        adAccountId: 'act-123',
        credentialId,
      }),
    ).rejects.toThrow(
      new UnauthorizedException(
        `Credential ${credentialId} not found or missing access token secret`,
      ),
    );
  });
});
