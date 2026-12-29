import { AsyncLocalStorage } from 'node:async_hooks';
import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { BrandAssetAutofillService } from '@api/collections/brands/services/brand-asset-autofill.service';
import { BrandDataMapper } from '@api/collections/brands/services/brand-data.mapper';
import { BrandFromUrlService } from '@api/collections/brands/services/brand-from-url.service';
import type { BrandGenerationService } from '@api/collections/brands/services/brand-generation.service';
import type { BrandKitAssetsService } from '@api/collections/brands/services/brand-kit-assets.service';
import type { BrandKitDraftService } from '@api/collections/brands/services/brand-kit-draft.service';
import type { BrandLifecycleService } from '@api/collections/brands/services/brand-lifecycle.service';
import type { BrandOsPreviewService } from '@api/collections/brands/services/brand-os-preview.service';
import { BrandOsRevisionsService } from '@api/collections/brands/services/brand-os-revisions.service';
import { BrandOsScanService } from '@api/collections/brands/services/brand-os-scan.service';
import { BrandPersistenceService } from '@api/collections/brands/services/brand-persistence.service';
import type { BrandRelocationService } from '@api/collections/brands/services/brand-relocation.service';
import { BrandWatermarkLogoService } from '@api/collections/brands/services/brand-watermark-logo.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import type { DefaultRecurringContentService } from '@api/collections/brands/services/default-recurring-content.service';
import { createCreditsWorld } from '@api/collections/credits/services/credits.world.testing';
import type { LinksService } from '@api/collections/links/services/links.service';
import type { ModelsService } from '@api/collections/models/services/models.service';
import type { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import type { SkillsService } from '@api/collections/skills/services/skills.service';
import type { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import type { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import { BrandScraperService } from '@api/services/brand-scraper/brand-scraper.service';
import type { BrandWebsiteParserService } from '@api/services/brand-scraper/brand-website-parser.service';
import type { PublicXBrandSourceService } from '@api/services/brand-scraper/public-x-brand-source.service';
import type { CacheService } from '@api/services/cache/cache.service';
import type { HeyGenIdentityService } from '@api/services/integrations/heygen/services/heygen-identity.service';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { MasterPromptGeneratorService } from '@api/services/knowledge-base/master-prompt-generator.service';
import type { TextGenerationCreditsService } from '@api/services/text-generation-credits/text-generation-credits.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import type { ConfigService } from '@libs/config/config.service';

/** What the website says about itself. */
const SCRAPED = {
  aboutText: 'We help founders ship.',
  companyName: 'Example',
  description: 'Example description',
  socialLinks: {},
  sourceUrl: 'https://example.com/',
  valuePropositions: ['Ship faster'],
};

const VOICE_REPLY = JSON.stringify({
  audience: ['Founders'],
  doNotSoundLike: ['Corporate'],
  messagingPillars: ['Ship'],
  sampleOutput: 'Ship today.',
  style: 'Concise',
  tone: 'Bold',
  topics: ['Shipping'],
  values: ['Clarity'],
});

/** Row locks, which the in-memory transactions do not need. */
const ROW_LOCK = /FROM "(brands|organizations|content_learning_accounts)"/;

type Transaction = (
  work: (tx: unknown) => Promise<unknown>,
  options?: unknown,
) => Promise<unknown>;

const passLocks = (client: Row): Row =>
  new Proxy(client, {
    get: (known, name: string) =>
      name === '$queryRaw'
        ? async (statement: { sql: string }) =>
            ROW_LOCK.test(statement.sql)
              ? [{ id: 'locked' }]
              : (known.$queryRaw as (query: unknown) => unknown)(statement)
        : known[name],
  });

/**
 * A brand made from a web address: the brand, scan, revision, voice and credit
 * services are real on in-memory tables. The website and the text model are
 * fakes.
 */
export function createBrandFromUrlWorld() {
  const credits = createCreditsWorld({
    defaults: {
      brand: {
        agentConfig: {},
        brandOsRevisionVersion: 0,
        description: null,
        isActive: true,
        primaryColor: null,
        text: null,
      },
      brandOsRevision: {
        generationRulesReviewHash: null,
        status: 'DRAFT',
      },
    },
    unique: { brand: ['slug'] },
  });
  const raw = credits.prisma as unknown as Row;
  const prisma = passLocks(
    new Proxy(raw, {
      get: (known, name: string) =>
        name === '$transaction'
          ? (work: (tx: unknown) => Promise<unknown>, options?: unknown) =>
              (known.$transaction as Transaction)(
                (tx) => work(passLocks(tx as Row)),
                options,
              )
          : known[name],
    }),
  ) as unknown as PrismaService;
  const { logger } = credits;
  // Approval checks the end card on a second connection while its transaction
  // holds the first; the pool here has room for that one read.
  const outside = AsyncLocalStorage.snapshot();
  const secondConnection = {
    brand: {
      findFirst: (args: Parameters<PrismaService['brand']['findFirst']>[0]) =>
        // tenant-scope-ignore: passes on the query of BrandWatermarkLogoService unchanged; its own filter is checked there
        outside(() => prisma.brand.findFirst(args)),
    },
  } as unknown as PrismaService;

  const web = {
    /** The addresses read, oldest first. */
    reads: [] as string[],
    /** What the site answers with; throw to fail the read. */
    read: (): Promise<typeof SCRAPED | Record<string, never>> =>
      Promise.resolve(SCRAPED),
  };
  // The real address check; only reading the page is faked.
  const scraper = new BrandScraperService(
    logger,
    {} as unknown as BrandWebsiteParserService,
    {} as unknown as ConfigService,
    {} as unknown as PublicXBrandSourceService,
  );
  Object.assign(scraper, {
    scrapeSetupSourceWithEvidence: async (url: string) => {
      web.reads.push(url);
      return {
        data: await web.read(),
        diagnostics: [],
        evidence: [],
        fontCandidates: [],
      };
    },
  });
  const model = {
    /** How often the text model was asked for a voice. */
    asked: 0,
    /** What the text model answers; throw to fail the call. */
    reply: (): string => VOICE_REPLY,
  };

  const brands = new BrandsService(
    prisma,
    logger,
    { invalidateByTags: async () => 0 } as unknown as CacheService,
    {
      invalidate: async () => undefined,
      invalidateByTags: async () => undefined,
    } as unknown as CacheInvalidationService,
    {
      invalidateForOrganization: async () => undefined,
    } as unknown as AccessBootstrapCacheService,
    {} as unknown as BrandRelocationService,
    {} as unknown as BrandGenerationService,
    {} as unknown as BrandKitAssetsService,
    {} as unknown as BrandKitDraftService,
    {} as unknown as BrandOsPreviewService,
    {
      installContentEngineOnOptIn: async () => undefined,
    } as unknown as DefaultRecurringContentService,
    {} as unknown as SkillsService,
    {} as unknown as BrandLifecycleService,
    {} as unknown as HeyGenIdentityService,
    {} as unknown as BrandAccessService,
  );
  const revisions = new BrandOsRevisionsService(
    prisma,
    {} as unknown as BrandKitAssetsService,
    new BrandWatermarkLogoService(secondConnection),
  );
  const mapper = new BrandDataMapper();
  const service = new BrandFromUrlService(
    brands,
    new BrandOsScanService(prisma, scraper, revisions, logger),
    revisions,
    scraper,
    new MasterPromptGeneratorService(
      credits.service,
      {} as unknown as ModelsService,
      {
        generateTextCompletionSync: async () => {
          model.asked += 1;
          return model.reply();
        },
      } as unknown as ReplicateService,
      logger,
      {} as unknown as TextGenerationCreditsService,
    ),
    new BrandPersistenceService(
      logger,
      brands,
      {} as unknown as LinksService,
      {} as unknown as OrganizationsService,
      mapper,
      {} as unknown as BrandAssetAutofillService,
    ),
    mapper,
    credits.service,
    prisma,
    {
      get: () => 'https://app.example.com/',
    } as unknown as ConfigService,
  );

  return { credits, model, prisma, service, web };
}
