import { DEFAULT_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { SkillRegistryService } from '@api/skills-pro/services/skill-registry.service';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, TestingModule } from '@nestjs/testing';

interface SkillRegistryEntry {
  slug: string;
  name: string;
  description: string;
  version: string;
  s3Key: string;
  category: string;
  checksum?: string;
}

interface CdnSkillRegistry {
  skills: SkillRegistryEntry[];
  bundle?: { price: number; stripePriceId?: string; name: string };
  bundlePrice?: number;
  updatedAt: string;
}

describe('SkillRegistryService', () => {
  let service: SkillRegistryService;
  let _configService: vi.Mocked<ConfigService>;
  let loggerService: vi.Mocked<LoggerService>;

  const mockSkills: SkillRegistryEntry[] = [
    {
      category: 'generation',
      checksum: 'sha256:image-gen',
      description: 'Generate images with AI',
      name: 'Image Gen Pro',
      s3Key: 'skills/image-gen-pro-v1.zip',
      slug: 'image-gen-pro',
      version: '1.0.0',
    },
    {
      category: 'editing',
      checksum: 'sha256:video-editor',
      description: 'Edit videos with AI',
      name: 'Video Editor',
      s3Key: 'skills/video-editor-v2.zip',
      slug: 'video-editor',
      version: '2.0.0',
    },
  ];

  const mockCdnRegistry: CdnSkillRegistry = {
    bundle: {
      name: 'Skills Pro Bundle',
      price: 4900,
      stripePriceId: 'price_bundle_123',
    },
    skills: mockSkills,
    updatedAt: '2026-01-15T00:00:00Z',
  };

  const getMutableService = () =>
    service as unknown as {
      cacheExpiresAt: number;
    };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SkillRegistryService,
        {
          provide: ConfigService,
          useValue: {
            cdnUrl: 'https://cdn.genfeed.ai',
          },
        },
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            error: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<SkillRegistryService>(SkillRegistryService);
    _configService = module.get(ConfigService);
    loggerService = module.get(LoggerService);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getRegistry', () => {
    it('should fetch registry from CDN and return normalized data', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        json: vi.fn().mockResolvedValue(mockCdnRegistry),
        ok: true,
      });
      global.fetch = mockFetch;

      const result = await service.getRegistry();

      expect(mockFetch.mock.calls[0][0]).toBe(
        'https://cdn.genfeed.ai/skills/registry.json',
      );
      expect(mockFetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
      expect(result).toEqual({
        bundlePrice: 49,
        skills: mockSkills,
        updatedAt: '2026-01-15T00:00:00Z',
      });
    });

    it('aborts a registry fetch that never answers instead of hanging', async () => {
      // The native timer behind AbortSignal.timeout cannot be driven by fake
      // timers, so the spy hands back a signal that has already timed out.
      const timeoutSpy = vi
        .spyOn(AbortSignal, 'timeout')
        .mockImplementation(() =>
          AbortSignal.abort(new DOMException('timed out', 'TimeoutError')),
        );
      global.fetch = vi.fn(
        (_url: string | URL | Request, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(init.signal?.reason),
            );
            if (init?.signal?.aborted) reject(init.signal.reason);
          }),
      ) as unknown as typeof fetch;

      const result = await service.getRegistry();

      expect(timeoutSpy.mock.calls[0][0]).toBe(DEFAULT_HTTP_TIMEOUT_MS);
      expect(result.skills).toEqual([]);
      expect(loggerService.warn.mock.calls[0][0]).toContain(
        'failed to fetch registry',
      );
    });

    it('should use bundlePrice from CDN when available instead of bundle.price', async () => {
      const cdnWithBundlePrice: CdnSkillRegistry = {
        ...mockCdnRegistry,
        bundlePrice: 39,
      };
      global.fetch = vi.fn().mockResolvedValue({
        json: vi.fn().mockResolvedValue(cdnWithBundlePrice),
        ok: true,
      });

      const result = await service.getRegistry();

      expect(result.bundlePrice).toBe(39);
    });

    it('should calculate bundlePrice from bundle.price (cents to dollars) when bundlePrice is not set', async () => {
      const cdnWithoutBundlePrice: CdnSkillRegistry = {
        bundle: {
          name: 'Bundle',
          price: 9900,
          stripePriceId: 'price_123',
        },
        skills: mockSkills,
        updatedAt: '2026-01-15T00:00:00Z',
      };
      global.fetch = vi.fn().mockResolvedValue({
        json: vi.fn().mockResolvedValue(cdnWithoutBundlePrice),
        ok: true,
      });

      const result = await service.getRegistry();

      expect(result.bundlePrice).toBe(99);
    });

    it('should support registries without a bundle stripePriceId', async () => {
      const cdnWithoutStripePriceId: CdnSkillRegistry = {
        bundle: {
          name: 'Bundle',
          price: 2900,
        },
        skills: mockSkills,
        updatedAt: '2026-01-15T00:00:00Z',
      };
      global.fetch = vi.fn().mockResolvedValue({
        json: vi.fn().mockResolvedValue(cdnWithoutStripePriceId),
        ok: true,
      });

      const result = await service.getRegistry();
      const stripePriceId = await service.getBundleStripePriceId();

      expect(result.bundlePrice).toBe(29);
      expect(stripePriceId).toBeUndefined();
    });

    it('should set bundlePrice to 0 when neither bundlePrice nor bundle exist', async () => {
      const cdnNoBundleInfo: CdnSkillRegistry = {
        skills: mockSkills,
        updatedAt: '2026-01-15T00:00:00Z',
      };
      global.fetch = vi.fn().mockResolvedValue({
        json: vi.fn().mockResolvedValue(cdnNoBundleInfo),
        ok: true,
      });

      const result = await service.getRegistry();

      expect(result.bundlePrice).toBe(0);
    });

    it('should return cached registry when cache is valid', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        json: vi.fn().mockResolvedValue(mockCdnRegistry),
        ok: true,
      });
      global.fetch = mockFetch;

      const first = await service.getRegistry();
      const second = await service.getRegistry();

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(second).toEqual(first);
    });

    it('should re-fetch registry after cache expires', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        json: vi.fn().mockResolvedValue(mockCdnRegistry),
        ok: true,
      });
      global.fetch = mockFetch;

      await service.getRegistry();

      // Expire cache by setting cacheExpiresAt to the past
      getMutableService().cacheExpiresAt = 0;

      await service.getRegistry();

      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('should not throw when CDN returns non-OK response and should return empty registry when nothing is cached', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
      });

      const result = await service.getRegistry();

      expect(result.skills).toEqual([]);
      expect(result.bundlePrice).toBe(0);
    });

    it('should not throw when fetch itself fails and should return empty registry when nothing is cached', async () => {
      global.fetch = vi
        .fn()
        .mockRejectedValue(new Error('Network unreachable'));

      const result = await service.getRegistry();

      expect(result.skills).toEqual([]);
      expect(result.bundlePrice).toBe(0);
    });

    it('should return the last cached registry when the CDN returns 403 after a prior success', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        json: vi.fn().mockResolvedValue(mockCdnRegistry),
        ok: true,
      });

      const first = await service.getRegistry();

      // Expire cache and simulate the CDN now returning 403.
      getMutableService().cacheExpiresAt = 0;
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        statusText: 'Forbidden',
      });

      const second = await service.getRegistry();

      expect(second).toEqual(first);
      expect(loggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('non-OK response'),
        expect.objectContaining({
          status: 403,
          url: 'https://cdn.genfeed.ai/skills/registry.json',
        }),
      );
    });

    it('should log a warning with status and url when the CDN returns 403 and nothing is cached', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        statusText: 'Forbidden',
      });

      await service.getRegistry();

      expect(loggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('non-OK response'),
        expect.objectContaining({
          status: 403,
          statusText: 'Forbidden',
          url: 'https://cdn.genfeed.ai/skills/registry.json',
        }),
      );
    });

    it('should not refetch the CDN within the negative-cache window after a failure', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        statusText: 'Forbidden',
      });
      global.fetch = mockFetch;

      await service.getRegistry();
      await service.getRegistry();

      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('should log fetching and caching events', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        json: vi.fn().mockResolvedValue(mockCdnRegistry),
        ok: true,
      });

      await service.getRegistry();

      expect(loggerService.log).toHaveBeenCalledWith(
        expect.stringContaining('fetching registry'),
        expect.objectContaining({
          url: 'https://cdn.genfeed.ai/skills/registry.json',
        }),
      );
      expect(loggerService.log).toHaveBeenCalledWith(
        expect.stringContaining('registry cached'),
        expect.objectContaining({ skillCount: 2 }),
      );
    });

    it('projects authenticated registry metadata without private fields', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        json: vi.fn().mockResolvedValue({
          ...mockCdnRegistry,
          skills: mockSkills.map((skill) => ({
            ...skill,
            body: '# private',
            downloadUrl: 'https://private.example.test/download',
            storageKey: 'private/storage/key',
          })),
        }),
        ok: true,
      });

      const result = await service.getMetadataRegistry();

      expect(result).toEqual({
        bundlePrice: 49,
        skills: [
          {
            category: 'generation',
            description: 'Generate images with AI',
            id: 'image-gen-pro',
            name: 'Image Gen Pro',
            slug: 'image-gen-pro',
            version: '1.0.0',
          },
          {
            category: 'editing',
            description: 'Edit videos with AI',
            id: 'video-editor',
            name: 'Video Editor',
            slug: 'video-editor',
            version: '2.0.0',
          },
        ],
        updatedAt: '2026-01-15T00:00:00Z',
      });

      const serialized = JSON.stringify(result);
      for (const forbiddenField of [
        'body',
        'checksum',
        'downloadUrl',
        's3Key',
        'storageKey',
      ]) {
        expect(serialized).not.toContain(forbiddenField);
      }
    });

    it('returns a smaller marketing-only storefront projection', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        json: vi.fn().mockResolvedValue(mockCdnRegistry),
        ok: true,
      });

      await expect(service.getStorefrontCatalog()).resolves.toEqual({
        bundlePrice: 49,
        skills: [
          {
            category: 'generation',
            description: 'Generate images with AI',
            name: 'Image Gen Pro',
            slug: 'image-gen-pro',
            version: '1.0.0',
          },
          {
            category: 'editing',
            description: 'Edit videos with AI',
            name: 'Video Editor',
            slug: 'video-editor',
            version: '2.0.0',
          },
        ],
        updatedAt: '2026-01-15T00:00:00Z',
      });
    });
  });

  describe('getBundleStripePriceId', () => {
    it('should return the bundle stripePriceId from registry', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        json: vi.fn().mockResolvedValue(mockCdnRegistry),
        ok: true,
      });

      const priceId = await service.getBundleStripePriceId();

      expect(priceId).toBe('price_bundle_123');
    });

    it('should return undefined when no bundle in registry', async () => {
      const cdnNoBundleInfo: CdnSkillRegistry = {
        skills: mockSkills,
        updatedAt: '2026-01-15T00:00:00Z',
      };
      global.fetch = vi.fn().mockResolvedValue({
        json: vi.fn().mockResolvedValue(cdnNoBundleInfo),
        ok: true,
      });

      const priceId = await service.getBundleStripePriceId();

      expect(priceId).toBeUndefined();
    });

    it('should use cached data if cache is valid', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        json: vi.fn().mockResolvedValue(mockCdnRegistry),
        ok: true,
      });
      global.fetch = mockFetch;

      await service.getRegistry();
      await service.getBundleStripePriceId();

      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('should re-fetch if cache is expired', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        json: vi.fn().mockResolvedValue(mockCdnRegistry),
        ok: true,
      });
      global.fetch = mockFetch;

      await service.getRegistry();

      getMutableService().cacheExpiresAt = 0;

      await service.getBundleStripePriceId();

      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  describe('getBundlePriceCents', () => {
    it('should return bundle price in cents from registry bundle', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        json: vi.fn().mockResolvedValue(mockCdnRegistry),
        ok: true,
      });

      const priceCents = await service.getBundlePriceCents();

      expect(priceCents).toBe(4900);
    });

    it('should convert bundlePrice dollars to cents when bundle.price is missing', async () => {
      const cdnWithBundlePriceOnly: CdnSkillRegistry = {
        bundlePrice: 39,
        skills: mockSkills,
        updatedAt: '2026-01-15T00:00:00Z',
      };
      global.fetch = vi.fn().mockResolvedValue({
        json: vi.fn().mockResolvedValue(cdnWithBundlePriceOnly),
        ok: true,
      });

      const priceCents = await service.getBundlePriceCents();

      expect(priceCents).toBe(3900);
    });

    it('should return undefined when no positive bundle price exists', async () => {
      const cdnNoBundleInfo: CdnSkillRegistry = {
        skills: mockSkills,
        updatedAt: '2026-01-15T00:00:00Z',
      };
      global.fetch = vi.fn().mockResolvedValue({
        json: vi.fn().mockResolvedValue(cdnNoBundleInfo),
        ok: true,
      });

      const priceCents = await service.getBundlePriceCents();

      expect(priceCents).toBeUndefined();
    });
  });

  describe('getSkillBySlug', () => {
    const registry = {
      bundlePrice: 49,
      skills: mockSkills,
      updatedAt: '2026-01-15T00:00:00Z',
    };

    it('should return the skill matching the slug', () => {
      const result = service.getSkillBySlug(registry, 'image-gen-pro');

      expect(result).toEqual(mockSkills[0]);
    });

    it('should return the second skill when its slug is queried', () => {
      const result = service.getSkillBySlug(registry, 'video-editor');

      expect(result).toEqual(mockSkills[1]);
    });

    it('should return undefined when slug is not found', () => {
      const result = service.getSkillBySlug(registry, 'nonexistent-skill');

      expect(result).toBeUndefined();
    });

    it('should return undefined when skills array is empty', () => {
      const emptyRegistry = {
        bundlePrice: 0,
        skills: [] as SkillRegistryEntry[],
        updatedAt: '2026-01-15T00:00:00Z',
      };

      const result = service.getSkillBySlug(emptyRegistry, 'image-gen-pro');

      expect(result).toBeUndefined();
    });
  });
});
