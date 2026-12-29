import type { CredentialDocument } from '@api/collections/credentials/schemas/credential.schema';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { PublishingQuotaTierService } from '@api/collections/organization-settings/services/publishing-quota-tier.service';
import type { OrganizationDocument } from '@api/collections/organizations/schemas/organization.schema';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { QuotaService } from '@api/services/quota/quota.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { assertTenantScopedQuery } from '@libs/prisma/tenant-guard';
import { HttpException, HttpStatus } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const objectId = () => 'test-object-id';

const makeCredential = (
  platform: string = CredentialPlatform.TWITTER,
): CredentialDocument =>
  ({
    id: objectId(),
    platform,
  }) as unknown as CredentialDocument;

const makeOrganization = (): OrganizationDocument =>
  ({
    id: objectId(),
    slug: 'acme',
  }) as unknown as OrganizationDocument;

describe('QuotaService', () => {
  let service: QuotaService;

  const mockPostsService = { count: vi.fn().mockResolvedValue(0) };
  const mockCredentialsService = { findOne: vi.fn() };
  const mockOrganizationsService = { findOne: vi.fn() };
  const mockOrganizationSettingsService = { findOne: vi.fn() };
  // The owner's caps stand unless a test names a tier.
  const mockQuotaTiers = { resolve: vi.fn() };
  const mockModuleRef = {
    get: vi.fn().mockReturnValue(mockPostsService),
  };
  const mockLogger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  beforeEach(async () => {
    mockQuotaTiers.resolve.mockResolvedValue('unmetered');
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        QuotaService,
        { provide: CredentialsService, useValue: mockCredentialsService },
        { provide: OrganizationsService, useValue: mockOrganizationsService },
        {
          provide: OrganizationSettingsService,
          useValue: mockOrganizationSettingsService,
        },
        { provide: PublishingQuotaTierService, useValue: mockQuotaTiers },
        { provide: ModuleRef, useValue: mockModuleRef },
        { provide: LoggerService, useValue: mockLogger },
      ],
    }).compile();

    service = module.get<QuotaService>(QuotaService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should throw NOT_FOUND when organization settings missing', async () => {
    mockOrganizationSettingsService.findOne.mockResolvedValue(null);
    const cred = makeCredential();
    const org = makeOrganization();
    await expect(service.checkQuota(cred, org)).rejects.toThrow(HttpException);
  });

  it('counts posts by domain platform for a Prisma INSTAGRAM credential', async () => {
    mockOrganizationSettingsService.findOne.mockResolvedValueOnce({
      quotaInstagram: 8,
    });
    mockPostsService.count.mockResolvedValueOnce(3);

    const result = await service.checkQuota(
      makeCredential('INSTAGRAM'),
      makeOrganization(),
    );

    expect(result.allowed).toBe(true);
    expect(result.currentCount).toBe(3);
    expect(result.dailyLimit).toBe(8);
    expect(result.platform).toBe(CredentialPlatform.INSTAGRAM);
    expect(mockPostsService.count).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        platform: CredentialPlatform.INSTAGRAM,
      }),
    );
    expect(mockPostsService.count.mock.calls[0]?.[1].platform).toBe(
      'instagram',
    );
  });

  it('should return allowed=true when current count < daily limit', async () => {
    mockOrganizationSettingsService.findOne.mockResolvedValueOnce({
      quotaTwitter: 10,
    });
    mockPostsService.count.mockResolvedValueOnce(5);

    const result = await service.checkQuota(
      makeCredential(CredentialPlatform.TWITTER),
      makeOrganization(),
    );

    expect(result.allowed).toBe(true);
    expect(result.currentCount).toBe(5);
    expect(result.dailyLimit).toBe(10);
    expect(result.platform).toBe(CredentialPlatform.TWITTER);
  });

  it('should return allowed=false when current count >= daily limit', async () => {
    mockOrganizationSettingsService.findOne.mockResolvedValueOnce({
      quotaYoutube: 3,
    });
    mockPostsService.count.mockResolvedValueOnce(3);

    const result = await service.checkQuota(
      makeCredential(CredentialPlatform.YOUTUBE),
      makeOrganization(),
    );

    expect(result.allowed).toBe(false);
    expect(result.currentCount).toBe(3);
    expect(result.dailyLimit).toBe(3);
  });

  it.each([
    CredentialPlatform.LINKEDIN,
    CredentialPlatform.THREADS,
    CredentialPlatform.FACEBOOK,
  ])(
    'treats unmapped platform %s as unmetered without counting posts',
    async (platform) => {
      mockOrganizationSettingsService.findOne.mockResolvedValueOnce({
        quotaTwitter: 5,
      });

      const result = await service.checkQuota(
        makeCredential(platform),
        makeOrganization(),
      );

      expect(result).toEqual({
        allowed: true,
        currentCount: 0,
        dailyLimit: 0,
        platform,
      });
      expect(mockPostsService.count).not.toHaveBeenCalled();
    },
  );

  it('treats a configured limit of 0 as unmetered without counting posts', async () => {
    mockOrganizationSettingsService.findOne.mockResolvedValueOnce({
      quotaTwitter: 0,
    });

    const result = await service.checkQuota(
      makeCredential(CredentialPlatform.TWITTER),
      makeOrganization(),
    );

    expect(result).toEqual({
      allowed: true,
      currentCount: 0,
      dailyLimit: 0,
      platform: CredentialPlatform.TWITTER,
    });
    expect(mockPostsService.count).not.toHaveBeenCalled();
  });

  it('treats a missing limit on a mapped platform as unmetered', async () => {
    mockOrganizationSettingsService.findOne.mockResolvedValueOnce({});

    const result = await service.checkQuota(
      makeCredential(CredentialPlatform.YOUTUBE),
      makeOrganization(),
    );

    expect(result.allowed).toBe(true);
    expect(result.dailyLimit).toBe(0);
    expect(mockPostsService.count).not.toHaveBeenCalled();
  });

  it('enforces a raised X cap (48/day)', async () => {
    mockOrganizationSettingsService.findOne.mockResolvedValueOnce({
      quotaTwitter: 48,
    });
    mockPostsService.count.mockResolvedValueOnce(47);

    const allowedResult = await service.checkQuota(
      makeCredential('TWITTER'),
      makeOrganization(),
    );
    expect(allowedResult.allowed).toBe(true);
    expect(allowedResult.dailyLimit).toBe(48);

    mockOrganizationSettingsService.findOne.mockResolvedValueOnce({
      quotaTwitter: 48,
    });
    mockPostsService.count.mockResolvedValueOnce(48);

    const blockedResult = await service.checkQuota(
      makeCredential('TWITTER'),
      makeOrganization(),
    );
    expect(blockedResult.allowed).toBe(false);
    expect(blockedResult.currentCount).toBe(48);
  });

  describe('what the organization has paid', () => {
    const owner = {
      quotaInstagram: 5,
      quotaTiktok: 1,
      quotaTwitter: 15,
      quotaYoutube: 5,
    };

    it.each(['TWITTER', 'INSTAGRAM', 'YOUTUBE', 'TIKTOK'])(
      'refuses a never-paid organization on %s whatever its cap says, asking for a payment',
      async (platform) => {
        mockQuotaTiers.resolve.mockResolvedValueOnce('trial');
        mockOrganizationSettingsService.findOne.mockResolvedValueOnce({
          ...owner,
          quotaInstagram: 100,
          quotaTwitter: 0,
          quotaYoutube: 100,
        });

        const result = await service.checkQuota(
          makeCredential(platform),
          makeOrganization(),
        );

        expect(result).toMatchObject({
          allowed: false,
          dailyLimit: 0,
          requiresPayment: true,
        });
      },
    );

    it('answers a never-paid publish with 402 and the plans link of its organization', async () => {
      mockQuotaTiers.resolve.mockResolvedValueOnce('trial');
      mockOrganizationsService.findOne.mockResolvedValueOnce(
        makeOrganization(),
      );
      mockOrganizationSettingsService.findOne.mockResolvedValueOnce(owner);

      const error = await service
        .verifyQuota(makeCredential('INSTAGRAM'), 'org-1')
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(
        HttpStatus.PAYMENT_REQUIRED,
      );
      expect((error as HttpException).getResponse()).toMatchObject({
        code: 'publishing_payment_required',
        meta: {
          upgradeUrl:
            'https://app.genfeed.ai/onboarding/plans?organization=acme',
        },
      });
    });

    it('holds a credit buyer to 5 a day on X though its cap says 15', async () => {
      mockQuotaTiers.resolve.mockResolvedValueOnce('credits');
      mockOrganizationSettingsService.findOne.mockResolvedValueOnce(owner);
      mockPostsService.count.mockResolvedValueOnce(5);

      const result = await service.checkQuota(
        makeCredential('TWITTER'),
        makeOrganization(),
      );

      expect(result).toMatchObject({ allowed: false, dailyLimit: 5 });
    });

    it('keeps a credit buyer below its own lower cap', async () => {
      mockQuotaTiers.resolve.mockResolvedValueOnce('credits');
      mockOrganizationSettingsService.findOne.mockResolvedValueOnce({
        ...owner,
        quotaYoutube: 2,
      });
      mockPostsService.count.mockResolvedValueOnce(1);

      const result = await service.checkQuota(
        makeCredential('YOUTUBE'),
        makeOrganization(),
      );

      expect(result).toMatchObject({ allowed: true, dailyLimit: 2 });
    });

    it('lets a plan keep a cap its owner raised to the plan ceiling', async () => {
      mockQuotaTiers.resolve.mockResolvedValueOnce('plan');
      mockOrganizationSettingsService.findOne.mockResolvedValueOnce({
        ...owner,
        quotaTwitter: 25,
      });
      mockPostsService.count.mockResolvedValueOnce(24);

      const result = await service.checkQuota(
        makeCredential('TWITTER'),
        makeOrganization(),
      );

      expect(result).toMatchObject({ allowed: true, dailyLimit: 25 });
    });

    it('cuts a plan cap set above the ceiling, and a cap of 0, to the ceiling', async () => {
      mockQuotaTiers.resolve.mockResolvedValue('plan');
      mockOrganizationSettingsService.findOne.mockResolvedValueOnce({
        ...owner,
        quotaTwitter: 1000,
      });
      mockPostsService.count.mockResolvedValueOnce(0);
      const raised = await service.checkQuota(
        makeCredential('TWITTER'),
        makeOrganization(),
      );

      mockOrganizationSettingsService.findOne.mockResolvedValueOnce({
        ...owner,
        quotaInstagram: 0,
      });
      mockPostsService.count.mockResolvedValueOnce(0);
      const unmetered = await service.checkQuota(
        makeCredential('INSTAGRAM'),
        makeOrganization(),
      );

      expect(raised.dailyLimit).toBe(25);
      expect(unmetered.dailyLimit).toBe(15);
    });
  });

  it('counts a 5-post X thread published today as one post', async () => {
    const credential = makeCredential('TWITTER');
    const organization = makeOrganization();
    const thread = [
      { id: 'root', parentId: null },
      { id: 'child-1', parentId: 'root' },
      { id: 'child-2', parentId: 'root' },
      { id: 'child-3', parentId: 'root' },
      { id: 'child-4', parentId: 'root' },
    ];
    mockOrganizationSettingsService.findOne.mockResolvedValueOnce({
      quotaTwitter: 15,
    });
    mockPostsService.count.mockImplementationOnce(
      async (_organizationId: string, where: { parentId?: string | null }) =>
        thread.filter(
          (post) => where.parentId === undefined || post.parentId === null,
        ).length,
    );

    const result = await service.checkQuota(credential, organization);

    expect(result).toEqual({
      allowed: true,
      currentCount: 1,
      dailyLimit: 15,
      platform: CredentialPlatform.TWITTER,
    });
    expect(mockPostsService.count).toHaveBeenCalledWith(
      organization.id.toString(),
      expect.objectContaining({
        credentialId: credential.id.toString(),
        parentId: null,
        platform: CredentialPlatform.TWITTER,
      }),
    );
  });

  it('allows the 15th X post of the day and blocks the 16th', async () => {
    mockOrganizationSettingsService.findOne.mockResolvedValueOnce({
      quotaTwitter: 15,
    });
    mockPostsService.count.mockResolvedValueOnce(14);
    const allowed = await service.checkQuota(
      makeCredential('TWITTER'),
      makeOrganization(),
    );
    expect(allowed.allowed).toBe(true);

    mockOrganizationSettingsService.findOne.mockResolvedValueOnce({
      quotaTwitter: 15,
    });
    mockPostsService.count.mockResolvedValueOnce(15);
    const blocked = await service.checkQuota(
      makeCredential('TWITTER'),
      makeOrganization(),
    );
    expect(blocked.allowed).toBe(false);
    expect(blocked.dailyLimit).toBe(15);
  });

  it('should not block publishing on unmapped platforms in verifyQuota', async () => {
    const org = makeOrganization();
    mockOrganizationsService.findOne.mockResolvedValueOnce(org);
    mockOrganizationSettingsService.findOne.mockResolvedValueOnce({});

    await expect(
      service.verifyQuota(
        makeCredential(CredentialPlatform.LINKEDIN),
        org.id.toString(),
      ),
    ).resolves.toBeUndefined();
  });

  it('should map each platform to its settings field', async () => {
    const platforms = [
      { key: 'quotaYoutube', platform: CredentialPlatform.YOUTUBE },
      { key: 'quotaTiktok', platform: CredentialPlatform.TIKTOK },
      { key: 'quotaInstagram', platform: CredentialPlatform.INSTAGRAM },
      { key: 'quotaTwitter', platform: CredentialPlatform.TWITTER },
    ] as const;

    for (const { key, platform } of platforms) {
      mockOrganizationSettingsService.findOne.mockResolvedValueOnce({
        [key]: 99,
      });
      mockPostsService.count.mockResolvedValueOnce(0);
      const result = await service.checkQuota(
        makeCredential(platform),
        makeOrganization(),
      );
      expect(result.dailyLimit).toBe(99);
    }
  });

  it('should throw NOT_FOUND when organization does not exist in verifyQuota', async () => {
    mockOrganizationsService.findOne.mockResolvedValueOnce(null);
    const cred = makeCredential();
    await expect(
      service.verifyQuota(cred, objectId().toString()),
    ).rejects.toThrow(HttpException);
  });

  it('should throw TOO_MANY_REQUESTS when quota exceeded', async () => {
    const org = makeOrganization();
    mockOrganizationsService.findOne.mockResolvedValueOnce(org);
    mockOrganizationSettingsService.findOne.mockResolvedValueOnce({
      quotaTwitter: 5,
    });
    mockPostsService.count.mockResolvedValueOnce(5);

    try {
      await service.verifyQuota(makeCredential(), org.id.toString());
      expect.fail('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  });

  it('should resolve without error when quota is available', async () => {
    const org = makeOrganization();
    mockOrganizationsService.findOne.mockResolvedValueOnce(org);
    mockOrganizationSettingsService.findOne.mockResolvedValueOnce({
      quotaTwitter: 10,
    });
    mockPostsService.count.mockResolvedValueOnce(3);

    await expect(
      service.verifyQuota(makeCredential(), org.id.toString()),
    ).resolves.toBeUndefined();
  });

  it('should return null when credential not found in getQuotaStatus', async () => {
    mockCredentialsService.findOne.mockResolvedValueOnce(null);
    mockOrganizationsService.findOne.mockResolvedValueOnce(makeOrganization());

    const result = await service.getQuotaStatus(
      objectId().toString(),
      objectId().toString(),
    );
    expect(result).toBeNull();
  });

  it('should return null when organization not found in getQuotaStatus', async () => {
    mockCredentialsService.findOne.mockResolvedValueOnce(makeCredential());
    mockOrganizationsService.findOne.mockResolvedValueOnce(null);

    const result = await service.getQuotaStatus(
      objectId().toString(),
      objectId().toString(),
    );
    expect(result).toBeNull();
  });

  it('should return quota check result when both credential and org exist', async () => {
    const cred = makeCredential();
    const org = makeOrganization();
    mockCredentialsService.findOne.mockResolvedValueOnce(cred);
    mockOrganizationsService.findOne.mockResolvedValueOnce(org);
    mockOrganizationSettingsService.findOne.mockResolvedValueOnce({
      quotaTwitter: 20,
    });
    mockPostsService.count.mockResolvedValueOnce(8);

    const result = await service.getQuotaStatus(
      cred.id.toString(),
      org.id.toString(),
    );
    expect(result).not.toBeNull();
    expect(result?.currentCount).toBe(8);
    expect(result?.dailyLimit).toBe(20);
    expect(result?.allowed).toBe(true);
  });

  it('looks the credential up inside the requested organization under the CLOUD tenant guard', async () => {
    const org = makeOrganization();
    const cred = makeCredential();
    mockCredentialsService.findOne.mockImplementationOnce(async (where) => {
      assertTenantScopedQuery({
        args: { where },
        isCloud: true,
        model: 'Credential',
        operation: 'findFirst',
        tenantModelNames: new Set(['Credential']),
      });
      return cred;
    });
    mockOrganizationsService.findOne.mockResolvedValueOnce(org);
    mockOrganizationSettingsService.findOne.mockResolvedValueOnce({
      quotaTwitter: 20,
    });

    const result = await runWithTenantContext(
      { organizationId: org.id.toString() },
      () => service.getQuotaStatus('credential_1', org.id.toString()),
    );

    expect(result).not.toBeNull();
    expect(mockCredentialsService.findOne).toHaveBeenCalledWith({
      id: 'credential_1',
      isDeleted: false,
      organizationId: org.id.toString(),
    });
  });

  it('should return null and log error when an exception occurs in getQuotaStatus', async () => {
    mockCredentialsService.findOne.mockRejectedValueOnce(new Error('db down'));

    const result = await service.getQuotaStatus(
      objectId().toString(),
      objectId().toString(),
    );
    expect(result).toBeNull();
    expect(mockLogger.error).toHaveBeenCalled();
  });
});
