import { isDeepStrictEqual } from 'node:util';
import {
  invalidateLearningDependencySource,
  learningFence,
} from '@api/collections/content-learning/services/learning-dependency.service';
import { learningPublicationOrganizationSelect } from '@api/collections/content-learning/services/learning-publication-source.types';
import { scheduleYoutubeDataDeletion } from '@api/collections/credentials/utils/youtube-data-deletion-schedule.util';
import { CreateOrganizationDto } from '@api/collections/organizations/dto/create-organization.dto';
import { UpdateOrganizationDto } from '@api/collections/organizations/dto/update-organization.dto';
import type { OrganizationDocument } from '@api/collections/organizations/schemas/organization.schema';
import {
  isSlugUniqueConstraintError,
  MAX_SLUG_ALLOCATION_ATTEMPTS,
  nextSlugCandidate,
  slugAllocationBase,
} from '@api/collections/shared/slug-allocation.util';
import { CACHE_PATTERNS } from '@api/common/constants/cache-patterns.constants';
import { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ValidationException } from '@api/exceptions/validation.exception';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BaseService } from '@api/shared/services/base/base.service';
import { paginatedQueryCacheTag } from '@api/shared/utils/query-cache/query-cache.util';
import { OrganizationCategory } from '@genfeedai/contracts';
import {
  applyExpertPublishApprovalDefault,
  isReservedAppRootSegment,
} from '@genfeedai/contracts/constants';
import type { IBrandAgentAutoPublish } from '@genfeedai/contracts/interfaces';
import { Prisma, toPrismaJson } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Optional,
} from '@nestjs/common';

const NON_ALPHANUMERIC_RUNS_PATTERN = /[^a-z0-9]+/g;
const REPEATED_HYPHENS_PATTERN = /-{2,}/g;
const EDGE_HYPHEN_PATTERN = /^-|-$/g;

const PRISMA_ORGANIZATION_CATEGORIES = new Set([
  'CREATOR',
  'BUSINESS',
  'AGENCY',
  'EXPERT',
]);

function normalizeOrganizationCategory(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }

  const key = value.toUpperCase();
  if (PRISMA_ORGANIZATION_CATEGORIES.has(key)) {
    return key;
  }

  throw new BadRequestException(`Unknown OrganizationCategory: ${value}`);
}

function normalizeOrganizationCategoryFields<T extends Record<string, unknown>>(
  dto: T,
): T {
  const normalized: Record<string, unknown> = { ...dto };

  if ('category' in normalized) {
    normalized.category = normalizeOrganizationCategory(normalized.category);
  }

  if ('accountType' in normalized) {
    normalized.accountType = normalizeOrganizationCategory(
      normalized.accountType,
    );
  }

  return normalized as T;
}

@Traced()
@Injectable()
export class OrganizationsService extends BaseService<
  OrganizationDocument,
  CreateOrganizationDto,
  UpdateOrganizationDto
> {
  private readonly populate = [
    // NOTE: logo and banner live in the 'cloud' database while Organization is
    // stored in 'auth', so those relations are fetched separately where needed.
    // Credit balances are fetched through the dedicated credits services in the
    // Prisma runtime, so keep organization reads limited to relations that
    // actually exist on the model.
    {
      path: 'settings',
      select: [
        'id',
        'isVoiceControlEnabled',
        'isWatermarkEnabled',
        'isGenerateVideosEnabled',
        'isGenerateArticlesEnabled',
        'isGenerateImagesEnabled',
        'isGenerateMusicEnabled',
        'isNotificationsDiscordEnabled',
        'isNotificationsTelegramEnabled',
        'isNotificationsEmailEnabled',
        'seatsLimit',
        'brandsLimit',
        'timezone',
        'isWebhookEnabled',
        'webhookEndpoint',
        'quotaYoutube',
        'quotaTiktok',
        'quotaTwitter',
        'quotaInstagram',
      ],
    },
  ];

  constructor(
    public readonly prisma: PrismaService,
    public readonly logger: LoggerService,
    @Optional()
    private readonly cacheInvalidationService?: CacheInvalidationService,
    @Optional()
    private readonly accessBootstrapCacheService?: AccessBootstrapCacheService,
  ) {
    super(prisma, 'organization', logger);
  }

  /**
   * Category normalization throws synchronously so existing unit tests that use
   * `expect(() => service.create(...)).toThrow()` still work. Slug-race retries
   * live in the async helper returned below.
   */
  create(createDto: CreateOrganizationDto): Promise<OrganizationDocument> {
    const normalizedDto = normalizeOrganizationCategoryFields(
      createDto as unknown as Record<string, unknown>,
    ) as unknown as CreateOrganizationDto & { label?: string; slug?: string };

    return this.createWithSlugRetry(normalizedDto);
  }

  private async createWithSlugRetry(
    normalizedDto: CreateOrganizationDto & { label?: string; slug?: string },
  ): Promise<OrganizationDocument> {
    const label =
      typeof normalizedDto.label === 'string' && normalizedDto.label.trim()
        ? normalizedDto.label.trim()
        : 'organization';
    const requestedSlug =
      typeof normalizedDto.slug === 'string' ? normalizedDto.slug.trim() : '';
    if (requestedSlug) {
      this.assertSlugNotReserved(requestedSlug);
    }
    const preferredSlug =
      requestedSlug || (await this.generateUniqueSlug(label));
    const allocationBase = slugAllocationBase(preferredSlug);

    let organization: OrganizationDocument | undefined;
    let lastError: unknown;

    for (let attempt = 0; attempt < MAX_SLUG_ALLOCATION_ATTEMPTS; attempt++) {
      const candidate =
        attempt === 0
          ? preferredSlug
          : nextSlugCandidate(preferredSlug, attempt);

      try {
        organization = await super.create(
          {
            ...normalizedDto,
            slug: candidate,
          } as CreateOrganizationDto,
          this.populate,
        );
        if (attempt > 0) {
          this.logger.warn('Organization slug race recovered with suffix', {
            attempt,
            operation: 'create',
            slug: candidate,
          });
        }
        break;
      } catch (error) {
        lastError = error;
        if (!isSlugUniqueConstraintError(error)) {
          throw error;
        }
        this.logger.warn(
          'Organization slug unique constraint collision; retrying',
          {
            attempt,
            operation: 'create',
            slug: candidate,
          },
        );
      }
    }

    if (!organization) {
      this.logger.error('Organization slug allocation exhausted', {
        attempts: MAX_SLUG_ALLOCATION_ATTEMPTS,
        base: allocationBase,
        operation: 'create',
      });
      throw lastError instanceof Error
        ? lastError
        : new BadRequestException(
            'Unable to allocate a unique organization slug after concurrent retries',
          );
    }

    return organization;
  }

  findOne(
    params: Record<string, unknown>,
  ): Promise<OrganizationDocument | null> {
    return super.findOne(params, this.populate);
  }

  async patch(
    id: string,
    updateDto: Partial<UpdateOrganizationDto>,
  ): Promise<OrganizationDocument> {
    if (updateDto.slug) {
      this.assertSlugNotReserved(updateDto.slug);
      const existing = await this.findBySlug(updateDto.slug);
      if (existing && existing.id.toString() !== id) {
        throw new BadRequestException(
          `Slug "${updateDto.slug}" is already taken`,
        );
      }
    }

    if (updateDto.prefix) {
      const prefix = updateDto.prefix.toUpperCase();

      // Prefix is immutable once set — reject if the org already has one.
      const org = await this.findOneSelect({ id: id }, { prefix: true });
      if (!org) {
        throw new NotFoundException('Organization');
      }

      if (org.prefix) {
        throw new ConflictException(
          `Organization already has prefix "${org.prefix}". Prefix is immutable once set.`,
        );
      }

      const isAvailable = await this.isPrefixAvailable(prefix);
      if (!isAvailable) {
        throw new ConflictException(`Prefix "${prefix}" is already taken`);
      }

      updateDto = { ...updateDto, prefix };
    }

    const normalizedDto = normalizeOrganizationCategoryFields(
      updateDto as Record<string, unknown>,
    ) as Partial<UpdateOrganizationDto>;

    const organization =
      normalizedDto.isDeleted === undefined
        ? await super.patch(id, normalizedDto, this.populate)
        : await this.patchOrganizationLearningSource(id, normalizedDto);

    if (normalizedDto.accountType !== undefined) {
      if (normalizedDto.accountType === OrganizationCategory.EXPERT) {
        // The patched organization is the target of this write, not
        // necessarily the request tenant (superadmin / member of a non-active
        // org); the controller already authorized the patch.
        await runWithTenantContext({ organizationId: id }, () =>
          this.applyExpertBrandDefaults(id),
        );
      }
    }

    // Bootstrap brands carry organization identity and account type.
    if (
      normalizedDto.accountType !== undefined ||
      normalizedDto.label !== undefined ||
      normalizedDto.slug !== undefined
    ) {
      await this.accessBootstrapCacheService?.invalidateForOrganization(id);
    }

    return organization;
  }

  private async patchOrganizationLearningSource(
    id: string,
    data: Partial<UpdateOrganizationDto>,
  ): Promise<OrganizationDocument> {
    if (!id) throw new ValidationException('Document ID is required');
    // Every guard-visible query below belongs to the patched organization
    // (`id`), which the controller already authorized; it is not necessarily
    // the request tenant (superadmin or a member of a non-active org).
    const organization = await runWithTenantContext(
      { organizationId: id },
      () =>
        this.prisma.$transaction(async (tx) => {
          await learningFence(tx, 'exclusive');
          // tenant-scope-ignore: authorized exact organization ID includes its own tombstone for the preexisting patch restoration semantics.
          const before = await tx.organization.findFirst({
            where: { id },
            select: learningPublicationOrganizationSelect,
          });
          if (!before) throw new NotFoundException('Organization', id);
          const where = { organizationId: id, isDeleted: false };
          const select = {
            id: true,
            organizationId: true,
            brandId: true,
            credentialId: true,
          } as const;
          const accounts = await tx.contentLearningAccount.findMany({
            where,
            select,
            orderBy: { id: 'asc' },
          });
          for (const account of accounts) {
            const rows = await tx.$queryRaw<{ id: string }[]>(
              Prisma.sql`SELECT "id" FROM "content_learning_accounts" WHERE "id" = ${account.id} AND "organizationId" = ${id} AND "brandId" = ${account.brandId} AND "credentialId" = ${account.credentialId} AND "isDeleted" = false FOR UPDATE`,
            );
            if (rows.length !== 1)
              throw new ConflictException(
                'Learning account changed during organization mutation.',
              );
          }
          // tenant-scope-ignore: lock only the authorized organization's discovered current tombstone state.
          const locked = await tx.$queryRaw<{ id: string }[]>(
            Prisma.sql`SELECT "id" FROM "organizations" WHERE "id" = ${id} AND "isDeleted" = ${before.isDeleted} FOR UPDATE`,
          );
          const currentAccounts = await tx.contentLearningAccount.findMany({
            where,
            select,
            orderBy: { id: 'asc' },
          });
          if (
            locked.length !== 1 ||
            !isDeepStrictEqual(accounts, currentAccounts)
          )
            throw new ConflictException(
              'Organization source discovery changed during mutation.',
            );
          const include = this.populateToInclude(this.populate) as
            | Prisma.OrganizationInclude
            | undefined;
          const updated = await tx.organization.update({
            where: { id, isDeleted: before.isDeleted },
            data: this.normalizeData(
              data,
            ) as Prisma.OrganizationUncheckedUpdateInput,
            ...(include ? { include } : {}),
          });
          if (
            !isDeepStrictEqual(before, {
              id: updated.id,
              isDeleted: updated.isDeleted,
            })
          ) {
            await invalidateLearningDependencySource(
              tx,
              'organization',
              id,
              id,
            );
            for (const account of accounts) {
              const result = await tx.contentLearningAccount.updateMany({
                where: scopedWhere(account.organizationId, account),
                data: { evidenceRevision: { increment: 1 } },
              });
              if (result.count !== 1)
                throw new ConflictException(
                  'Learning account changed during organization invalidation.',
                );
            }
            if (updated.isDeleted)
              await scheduleYoutubeDataDeletion(tx, { organizationId: id });
          }
          return this.normalizeDocument(updated);
        }),
    );
    await this.cacheService?.invalidateByTags([
      this.collectionName,
      `collection:${this.collectionName}`,
      `query:${this.collectionName}`,
      paginatedQueryCacheTag(this.collectionName),
    ]);
    return organization;
  }

  override async remove(id: string): Promise<OrganizationDocument | null> {
    return this.patch(id, { isDeleted: true });
  }

  /**
   * Expert Path: publish approval is on by default for every brand of an
   * expert organization, unless the operator already enabled auto-publish.
   */
  private async applyExpertBrandDefaults(organizationId: string) {
    const brands = await this.prisma.brand.findMany({
      select: { agentConfig: true, id: true },
      where: scopedWhere(organizationId),
    });

    for (const brand of brands) {
      const agentConfig =
        brand.agentConfig &&
        typeof brand.agentConfig === 'object' &&
        !Array.isArray(brand.agentConfig)
          ? (brand.agentConfig as Record<string, unknown>)
          : {};
      const autoPublish = (agentConfig.autoPublish ?? undefined) as
        | IBrandAgentAutoPublish
        | undefined;
      const nextAutoPublish = applyExpertPublishApprovalDefault(autoPublish);
      if (nextAutoPublish === autoPublish) {
        continue;
      }

      await this.prisma.brand.update({
        data: {
          agentConfig: toPrismaJson({
            ...agentConfig,
            autoPublish: nextAutoPublish,
          }),
        },
        where: scopedWhere(organizationId, { id: brand.id }),
      });
      await this.cacheInvalidationService?.invalidate(
        CACHE_PATTERNS.BRANDS_SINGLE(brand.id),
        CACHE_PATTERNS.BRANDS_LIST(organizationId),
      );
    }
  }

  /**
   * Count organizations matching filter
   */
  count(filter: Prisma.OrganizationWhereInput): Promise<number> {
    return this.prisma.organization.count({ where: filter });
  }

  /**
   * Find an organization by its unique prefix (case-insensitive via collation)
   */
  findByPrefix(prefix: string): Promise<OrganizationDocument | null> {
    return this.findOne({
      prefix: prefix.toUpperCase(),
    });
  }

  /**
   * Check if a prefix is already taken
   */
  async isPrefixAvailable(prefix: string): Promise<boolean> {
    const count = await this.count({
      isDeleted: false,
      prefix: prefix.toUpperCase(),
    });
    return count === 0;
  }

  /**
   * Generate a URL-friendly slug from a label
   */
  generateSlug(label: string): string {
    return label
      .toLowerCase()
      .replace(NON_ALPHANUMERIC_RUNS_PATTERN, '-')
      .replace(REPEATED_HYPHENS_PATTERN, '-')
      .replace(EDGE_HYPHEN_PATTERN, '');
  }

  /**
   * The slug is the first URL segment, shared with the top-level app routes
   * (`/turbo`, `/clipper`, ...), so those names can never be an organization.
   */
  private assertSlugNotReserved(slug: string): void {
    if (isReservedAppRootSegment(slug)) {
      throw new BadRequestException(
        `Slug "${slug}" is reserved. Choose a different one.`,
      );
    }
  }

  /**
   * Find an organization by its slug
   */
  async findBySlug(slug: string): Promise<OrganizationDocument | null> {
    return this.findOne({ slug });
  }

  /**
   * Generate a unique slug, appending a counter if needed.
   * Soft-deleted organizations still reserve their slugs at the database
   * constraint and must participate in collision checks.
   * Pass `excludeOrgId` when updating an existing org's slug to avoid
   * treating the org's own current slug as a collision.
   */
  async generateUniqueSlug(
    label: string,
    excludeOrgId?: string,
  ): Promise<string> {
    const base = this.generateSlug(label);
    if (base.length < 2) {
      throw new BadRequestException('Label too short to generate a valid slug');
    }
    let candidate = base;
    let counter = 2;
    while (true) {
      const filter: Prisma.OrganizationWhereInput = {
        slug: candidate,
      };
      if (excludeOrgId) {
        filter.id = { not: excludeOrgId };
      }
      if (
        !isReservedAppRootSegment(candidate) &&
        !(await this.prisma.organization.findFirst({
          where: filter,
          select: { id: true },
        }))
      ) {
        break;
      }
      candidate = `${base}-${counter}`;
      counter++;
    }
    return candidate;
  }

  /**
   * Get the default GetShareable organization
   * Used for assigning getshareable.app users to a shared organization
   */
  getGetShareableOrganization(): Promise<OrganizationDocument | null> {
    return this.findOne({
      label: 'GetShareable',
    });
  }
}
