import {
  characterAssetIdsFromRow,
  personaReferencesAnyWhere,
} from '@api/collections/personas/utils/persona-references.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  hasMediaRecordAccess,
  isMediaScopeMember,
  isPendingMediaSource,
  MEDIA_DELIVERY_POLICY_VERSION,
  MEDIA_DELIVERY_SOURCE_SELECT,
  mediaSourceIdentity,
  protectedPreviewCategory,
  requireStoredMediaKey,
} from '@api/services/media-urls/media-delivery-policy.util';
import { createTenantTtlCache } from '@api/services/media-urls/media-signing-cache.util';
import { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { isCloudDeployment } from '@genfeedai/config';
import { PersonaAvailabilityMode, PostVisibility } from '@genfeedai/contracts';
import { INSTAGRAM_COVER_IMAGE_SETTING_KEY } from '@genfeedai/contracts/api-types/contracts/instagram-publishing.contract';
import type {
  MediaAssetProjection,
  MediaDeliveryGrant,
  MediaDeliveryPurpose,
  MediaDeliveryScope,
  MediaDeliverySource,
  MediaResourceProjection,
} from '@genfeedai/contracts/interfaces';
import { AssetCategory, AssetParent, type Prisma } from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import {
  crossOrgUnsafe,
  runWithTenantContext,
} from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import {
  ForbiddenException,
  Injectable,
  type OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';

const HTTP_PROTOCOL_PREFIX_PATTERN = /^https?:\/\//i;
const MAX_LOGGED_GRANT_SKIPS = 10_000;

/** Only record identities cross this boundary; raw URLs/keys are never inputs. */
@Traced()
@Injectable()
export class AuthorizedMediaUrlService implements OnModuleInit {
  private hasReportedMisconfiguration = false;
  private readonly loggedGrantSkips = new Set<string>();
  private readonly signingCache = createSigningCache();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly urls: MediaUrlService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * An enabled issuer without CDN signing turns every preview into a silent
   * "unavailable". Surface that once at boot instead; never block startup.
   */
  onModuleInit(): void {
    this.reportMisconfiguration('startup');
  }

  public get isEnabled(): boolean {
    return isCloudDeployment() && this.config.isAuthorizedMediaDeliveryEnabled;
  }

  async issueOriginal(
    scope: MediaDeliveryScope,
    ingredientId: string,
  ): Promise<MediaDeliveryGrant> {
    const [source] = await this.readSources(scope.organizationId, [
      ingredientId,
    ]);
    this.requireRecordAccess(source, scope);
    return this.grant(
      source.id,
      requireStoredMediaKey(source),
      'original-download',
    );
  }

  async projectIngredients(
    scope: MediaDeliveryScope,
    ingredientIds: readonly string[],
  ): Promise<MediaResourceProjection[]> {
    if (ingredientIds.length === 0) return [];
    const sources = await this.readCached(scope.organizationId, ingredientIds);
    const projections = sources
      .filter((source) => hasMediaRecordAccess(source, scope))
      .map((source) => this.projectSource(source));
    // An id this organization does not own can still be a reference image of a
    // character another organization granted to the caller's brand. Only that
    // one share relation opens another organization's media here; every other
    // foreign id stays unresolved and renders as unavailable.
    const owned = new Set(sources.map((source) => source.id));
    const foreignIds = [...new Set(ingredientIds)].filter(
      (id) => !owned.has(id),
    );
    if (foreignIds.length === 0) return projections;
    const shared = await this.readGrantedCharacterSources(scope, foreignIds);
    return [
      ...projections,
      ...shared.map((source) => this.projectSource(source)),
    ];
  }

  private projectSource(source: MediaDeliverySource): MediaResourceProjection {
    return {
      grant: this.previewGrant(source),
      ingredientId: source.id,
      metadataId: source.metadataId,
    };
  }

  /** Internal execution capability; there is deliberately no HTTP route. */
  async issueServerPublish(
    organizationId: string,
    ingredientIds: readonly string[],
  ): Promise<Map<string, string>> {
    return this.grantAll(
      ingredientIds,
      await this.readSources(organizationId, ingredientIds),
    );
  }

  /**
   * Same capability for publishing a post: deleting an asset from the Library
   * does not take it out of the posts that already use it.
   */
  async issuePostPublish(
    organizationId: string,
    ingredientIds: readonly string[],
  ): Promise<Map<string, string>> {
    const sources = await this.readPostMediaSources(
      organizationId,
      ingredientIds,
    );
    const found = new Set(sources.map((source) => source.id));
    const missing = [...new Set(ingredientIds)].filter((id) => !found.has(id));
    if (missing.length > 0) {
      sources.push(...(await this.readDeletedCovers(organizationId, missing)));
    }
    return this.grantAll(ingredientIds, sources);
  }

  private grantAll(
    ingredientIds: readonly string[],
    sources: readonly MediaDeliverySource[],
  ): Map<string, string> {
    if (sources.length !== new Set(ingredientIds).size) {
      throw new NotFoundException('Publication media is unavailable');
    }
    return new Map(
      sources.map((source) => [
        source.id,
        this.grant(
          source.id,
          requireStoredMediaKey(source),
          'original-download',
        ).url as string,
      ]),
    );
  }

  /**
   * Internal execution capability for ingredients a provider fetches for an
   * organization's run: the organization's own media, plus the reference
   * images of characters granted to the run's brand. Every id must resolve,
   * so one foreign, deleted or revoked id fails the whole call and no URL
   * for the others is returned either.
   */
  async issueExecutionUrls(
    scope: MediaDeliveryScope,
    ingredientIds: readonly string[],
  ): Promise<Map<string, string>> {
    const unique = [...new Set(ingredientIds)];
    const urls = new Map<string, string>();
    if (unique.length === 0) return urls;
    for (const source of await this.readSources(scope.organizationId, unique)) {
      urls.set(
        source.id,
        this.grant(
          source.id,
          requireStoredMediaKey(source),
          'original-download',
        ).url as string,
      );
    }
    const missing = unique.filter((id) => !urls.has(id));
    if (missing.length > 0) {
      for (const grant of await this.projectGrantedCharacterMedia(
        scope,
        missing,
      )) {
        if (grant.url) urls.set(grant.id, grant.url);
      }
    }
    if (unique.some((id) => !urls.has(id))) {
      throw new NotFoundException('Media is unavailable');
    }
    return urls;
  }

  /**
   * Internal execution capability for brand assets (references, logos,
   * banners) that a provider or renderer fetches. Like `issueServerPublish`
   * it has no HTTP route; assets are read inside the organization and an id
   * without a trusted stored key yields no URL.
   */
  async issueServerAssetUrls(
    organizationId: string,
    assetIds: readonly string[],
  ): Promise<Map<string, string>> {
    if (!organizationId)
      throw new ForbiddenException('An organization is required');
    const urls = new Map<string, string>();
    if (assetIds.length === 0) return urls;
    const assets = await this.prisma.asset.findMany({
      select: { id: true, cloudObjectKey: true },
      where: {
        id: { in: [...new Set(assetIds)].slice(0, 500) },
        parentOrgId: organizationId,
        isDeleted: false,
      },
    });
    for (const asset of assets) {
      const key = trustedAssetKey(asset.cloudObjectKey);
      if (!key) continue;
      try {
        urls.set(
          asset.id,
          this.grant(asset.id, key, 'original-download').url as string,
        );
      } catch (error) {
        // A signing outage is not an asset problem: fail the whole call.
        if (error instanceof ServiceUnavailableException) throw error;
      }
    }
    return urls;
  }

  async issuePublicDerivative(
    scope: MediaDeliveryScope,
    ingredientId: string,
    purpose: Exclude<MediaDeliveryPurpose, 'preview'>,
  ): Promise<MediaDeliveryGrant> {
    const [source] = await this.readSources(scope.organizationId, [
      ingredientId,
    ]);
    this.requireRecordAccess(source, scope);
    // The existing explicit share flag authorizes share/OG delivery only.
    // Social publication requires its separate approval/execution boundary.
    if (
      !(await this.hasPublicPermission(source)) ||
      purpose === 'public-social'
    ) {
      throw new ForbiddenException(
        'This media has no public-delivery permission',
      );
    }
    const variant = await this.prisma.mediaDeliveryVariant.findFirst({
      where: {
        ingredientId,
        isDeleted: false,
        organizationId: scope.organizationId,
        policyVersion: MEDIA_DELIVERY_POLICY_VERSION,
        purpose,
        sourceIdentity: mediaSourceIdentity(source),
        state: 'READY',
      },
      select: { storageKey: true },
    });
    if (
      !variant?.storageKey?.startsWith(
        `public/media/${scope.organizationId}/${purpose}/${mediaSourceIdentity(source)}.`,
      )
    )
      return this.unavailable(ingredientId, purpose, 'PENDING');
    return this.grant(source.id, variant.storageKey, purpose);
  }

  async hasPublicPermission(source: MediaDeliverySource): Promise<boolean> {
    if (source.isPublic || source.scope === 'PUBLIC') return true;
    if (!source.organizationId) return false;
    return Boolean(
      await this.prisma.post.findFirst({
        select: { id: true },
        where: {
          organizationId: source.organizationId,
          isDeleted: false,
          visibility: PostVisibility.PUBLIC,
          ingredientLinks: {
            some: {
              ingredient: {
                id: source.id,
                organizationId: source.organizationId,
                isDeleted: false,
              },
            },
          },
        },
      }),
    );
  }

  async readPublicSources(
    ingredientIds: readonly string[],
  ): Promise<MediaDeliverySource[]> {
    const discovered = await crossOrgUnsafe(() =>
      // tenant-scope-ignore: explicit canonical public/share discovery; subsequent variant reads are organization-bound.
      this.prisma.ingredient.findMany({
        select: MEDIA_DELIVERY_SOURCE_SELECT,
        where: {
          id: { in: [...new Set(ingredientIds)].slice(0, 500) },
          isDeleted: false,
          OR: [
            { isPublic: true },
            { scope: 'PUBLIC' },
            {
              postLinks: {
                some: {
                  post: {
                    isDeleted: false,
                    visibility: PostVisibility.PUBLIC,
                  },
                },
              },
            },
          ],
        },
      }),
    );
    const publicIds = new Set(
      discovered
        .filter((source) => source.isPublic || source.scope === 'PUBLIC')
        .map((source) => source.id),
    );
    const grouped = new Map<string, string[]>();
    for (const source of discovered) {
      if (source.organizationId && !publicIds.has(source.id)) {
        grouped.set(source.organizationId, [
          ...(grouped.get(source.organizationId) ?? []),
          source.id,
        ]);
      }
    }
    const batches = await Promise.all(
      [...grouped].map(([organizationId, ids]) => {
        const ingredient = {
          id: { in: ids },
          organizationId,
          isDeleted: false,
        };
        return this.prisma.post.findMany({
          select: {
            ingredientLinks: {
              where: { ingredient },
              select: { ingredientId: true },
            },
          },
          where: {
            organizationId,
            isDeleted: false,
            visibility: PostVisibility.PUBLIC,
            ingredientLinks: { some: { ingredient } },
          },
        });
      }),
    );
    for (const link of batches.flat().flatMap((p) => p.ingredientLinks))
      publicIds.add(link.ingredientId);
    return discovered.filter((source) => publicIds.has(source.id));
  }

  /** Anonymous share access is authorized by canonical public consent, never an owner impersonation. */
  async projectPublicIngredients(
    ingredientIds: readonly string[],
    purpose: 'public-share' | 'public-og' = 'public-share',
  ): Promise<MediaResourceProjection[]> {
    // Most public responses carry no media id. Without this return each one,
    // the health check included, took a pool connection for an `IN ()` query.
    if (ingredientIds.length === 0) return [];
    if (ingredientIds.length > 500) {
      const projections: MediaResourceProjection[] = [];
      for (let index = 0; index < ingredientIds.length; index += 500) {
        projections.push(
          ...(await this.projectPublicIngredients(
            ingredientIds.slice(index, index + 500),
            purpose,
          )),
        );
      }
      return projections;
    }
    const sources = await this.readPublicSources(ingredientIds);
    const organizations = [
      ...new Set(
        sources
          .map((source) => source.organizationId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const variants = (
      await Promise.all(
        organizations.map((organizationId) =>
          this.prisma.mediaDeliveryVariant.findMany({
            where: {
              organizationId,
              isDeleted: false,
              ingredientId: { in: sources.map((source) => source.id) },
              policyVersion: MEDIA_DELIVERY_POLICY_VERSION,
              purpose,
            },
          }),
        ),
      )
    ).flat();
    return sources.map((source) => {
      const identity = mediaSourceIdentity(source);
      const variant = variants.find(
        (entry) =>
          entry.ingredientId === source.id &&
          entry.sourceIdentity === identity &&
          entry.organizationId === source.organizationId,
      );
      return {
        ingredientId: source.id,
        metadataId: source.metadataId,
        grant:
          variant?.state === 'READY' &&
          variant.storageKey?.startsWith(
            `public/media/${source.organizationId}/${purpose}/${identity}.`,
          )
            ? this.safeGrant(
                source,
                () => variant.storageKey as string,
                purpose,
              )
            : this.unavailable(
                source.id,
                purpose,
                !protectedPreviewCategory(source)
                  ? 'UNSUPPORTED'
                  : variant?.state === 'FAILED'
                    ? 'FAILED'
                    : variant?.state === 'UNSUPPORTED'
                      ? 'UNSUPPORTED'
                      : 'PENDING',
              ),
      };
    });
  }

  async projectAssets(
    scope: MediaDeliveryScope,
    assetIds: readonly string[],
  ): Promise<MediaAssetProjection[]> {
    if (assetIds.length === 0) return [];
    // Brand identity (logo, banner) is not generated media: it renders in the
    // brand switcher for every brand the member can open, so it skips the
    // selected-brand gate. Everything else stays gated.
    const orgId = scope.organizationId;
    const now = Date.now();
    const { hits: assets, missing } = this.signingCache.assets.partition(
      orgId,
      [...new Set(assetIds)].slice(0, 500),
      now,
    );
    if (missing.length > 0) {
      const fetched = await this.fetchAssets(orgId, missing);
      for (const asset of fetched) {
        if (resolveAssetStorageKey(asset))
          this.signingCache.assets.set(orgId, asset.id, asset, now);
        assets.push(asset);
      }
    }
    const visible = new Map<string, MediaAssetProjection>(
      assetIds.map((assetId) => [assetId, { assetId, url: null }]),
    );
    for (const asset of assets) {
      const isBrandIdentity =
        asset.parentType === AssetParent.BRAND &&
        BRAND_IDENTITY_CATEGORIES.includes(asset.category);
      // Logos and banners without a stored key resolve at `<folder>/<id>`, the
      // same key the brand kit resolver builds the unsigned URL from.
      const key = trustedAssetKey(
        asset.cloudObjectKey ||
          (isBrandIdentity
            ? `${BRAND_IDENTITY_FOLDERS[asset.category]}/${asset.id}`
            : null),
      );
      if (
        !key ||
        (!isBrandIdentity &&
          scope.brandId &&
          asset.parentBrandId !== scope.brandId &&
          !isMediaScopeMember(scope, asset.userId))
      ) {
        continue;
      }
      visible.set(asset.id, {
        assetId: asset.id,
        url: this.safeAssetUrl(asset.id, scope.organizationId, key),
      });
    }
    return [...visible.values()];
  }

  /**
   * Anonymous profile access to brand identity. A public profile shows the
   * brand's logo and banner, so those two asset kinds are signed for any
   * visitor, but only when the owning brand is PUBLIC and not deleted. Every
   * other asset (references, generated media) stays unreachable here, and an
   * id that does not qualify resolves to a null URL like any withheld asset.
   */
  async projectPublicBrandAssets(
    assetIds: readonly string[],
  ): Promise<MediaAssetProjection[]> {
    if (assetIds.length === 0) return [];
    const requested = [...new Set(assetIds)].slice(0, 500);
    const identities = await crossOrgUnsafe(() =>
      // tenant-scope-ignore: anonymous public-profile discovery; the owning brand's PUBLIC scope below is the authorization.
      this.prisma.asset.findMany({
        select: {
          id: true,
          category: true,
          cloudObjectKey: true,
          parentBrandId: true,
        },
        where: {
          id: { in: requested },
          isDeleted: false,
          parentType: AssetParent.BRAND,
          category: { in: BRAND_IDENTITY_CATEGORIES },
        },
      }),
    );
    const brandIds = [
      ...new Set(
        identities
          .map((asset) => asset.parentBrandId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const publicBrands =
      brandIds.length === 0
        ? []
        : await crossOrgUnsafe(() =>
            // tenant-scope-ignore: anonymous public-profile discovery; only PUBLIC, non-deleted brands qualify.
            this.prisma.brand.findMany({
              select: { id: true, organizationId: true },
              where: {
                id: { in: brandIds },
                isDeleted: false,
                scope: 'PUBLIC',
              },
            }),
          );
    const organizationByBrand = new Map(
      publicBrands.map((brand) => [brand.id, brand.organizationId]),
    );
    const visible = new Map<string, MediaAssetProjection>(
      requested.map((assetId) => [assetId, { assetId, url: null }]),
    );
    for (const asset of identities) {
      const organizationId = asset.parentBrandId
        ? organizationByBrand.get(asset.parentBrandId)
        : undefined;
      const key = trustedAssetKey(
        asset.cloudObjectKey ||
          `${BRAND_IDENTITY_FOLDERS[asset.category]}/${asset.id}`,
      );
      if (!organizationId || !key) continue;
      visible.set(asset.id, {
        assetId: asset.id,
        url: this.safeAssetUrl(asset.id, organizationId, key),
      });
    }
    return [...visible.values()];
  }

  /** Live assets only: what generation, execution and new posts may use. */
  readSources(
    organizationId: string,
    ingredientIds: readonly string[],
  ): Promise<MediaDeliverySource[]> {
    return this.findSources(organizationId, ingredientIds, {
      isDeleted: false,
    });
  }

  /**
   * Live assets, plus deleted ones that a live post of the organization still
   * uses and whose file is still stored. Only for showing and publishing posts.
   */
  readPostMediaSources(
    organizationId: string,
    ingredientIds: readonly string[],
  ): Promise<MediaDeliverySource[]> {
    return this.findSources(organizationId, ingredientIds, {
      OR: [
        { isDeleted: false },
        {
          postLinks: {
            some: { organizationId, post: { isDeleted: false } },
          },
          storagePurgedAt: null,
        },
      ],
    });
  }

  /** A cover image is named in the post's settings, not linked to the post. */
  private async readDeletedCovers(
    organizationId: string,
    ingredientIds: readonly string[],
  ): Promise<MediaDeliverySource[]> {
    const named = await Promise.all(
      ingredientIds.map((id) =>
        this.prisma.post.findFirst({
          select: { id: true },
          where: {
            isDeleted: false,
            organizationId,
            targetSettings: {
              equals: id,
              path: [INSTAGRAM_COVER_IMAGE_SETTING_KEY],
            },
          },
        }),
      ),
    );
    return this.findSources(
      organizationId,
      ingredientIds.filter((_id, index) => named[index]),
      { storagePurgedAt: null },
    );
  }

  private async findSources(
    organizationId: string,
    ingredientIds: readonly string[],
    where: Prisma.IngredientWhereInput,
  ): Promise<MediaDeliverySource[]> {
    if (!organizationId)
      throw new ForbiddenException('An organization is required');
    if (ingredientIds.length > 500) {
      const sources: MediaDeliverySource[] = [];
      for (let index = 0; index < ingredientIds.length; index += 500) {
        sources.push(
          ...(await this.findSources(
            organizationId,
            ingredientIds.slice(index, index + 500),
            where,
          )),
        );
      }
      return sources;
    }
    // tenant-scope-ignore: filtered by organizationId below; each caller states which deleted assets it may read
    return this.prisma.ingredient.findMany({
      select: MEDIA_DELIVERY_SOURCE_SELECT,
      where: {
        ...where,
        id: { in: [...new Set(ingredientIds)] },
        organizationId,
      },
    });
  }

  /**
   * Reference images (every reference, not only the primary) of characters
   * granted to the caller's organization (#6037). Only an active grant whose receiving availability includes the
   * caller's brand yields a grant, read from the owning organization; a
   * revoked or missing grant yields nothing, so access ends on the next call.
   */
  async projectGrantedCharacterMedia(
    scope: MediaDeliveryScope,
    ingredientIds: readonly string[],
  ): Promise<MediaDeliveryGrant[]> {
    const sources = await this.readGrantedCharacterSources(
      scope,
      ingredientIds,
    );
    return sources.map((source) =>
      this.grant(source.id, requireStoredMediaKey(source), 'preview'),
    );
  }

  /**
   * The sources among `ingredientIds` that are reference images of a character
   * granted to the caller's brand, read from the owning organization. The
   * owning organization is read under its own tenant context, so the tenant
   * guard still sees a query that is scoped to the organization it names; no
   * cross-organization escape hatch is involved.
   */
  async readGrantedCharacterSources(
    scope: MediaDeliveryScope,
    ingredientIds: readonly string[],
  ): Promise<MediaDeliverySource[]> {
    if (ingredientIds.length === 0 || !scope.brandId) return [];
    const requested = [...new Set(ingredientIds)];
    const grants = await this.prisma.personaGrant.findMany({
      select: {
        availabilityMode: true,
        availableBrandIds: true,
        ownerOrganizationId: true,
        persona: {
          select: {
            avatarIngredientId: true,
            organizationId: true,
            references: {
              select: { ingredientId: true, position: true },
              where: { ingredientId: { in: requested } },
            },
          },
        },
      },
      where: {
        persona: {
          is: {
            isDeleted: false,
            OR: personaReferencesAnyWhere(requested),
          },
        },
        recipientOrganizationId: scope.organizationId,
        revokedAt: null,
      },
    });
    const idsByOwner = new Map<string, string[]>();
    for (const grant of grants) {
      const isGrantedToBrand =
        grant.availabilityMode === PersonaAvailabilityMode.ALL_BRANDS ||
        (grant.availabilityMode === PersonaAvailabilityMode.SELECTED_BRANDS &&
          (grant.availableBrandIds ?? []).includes(scope.brandId));
      // A grant is only good while its character still belongs to the
      // organization that issued it (a character that moved with its brand is
      // never served on the previous owner's word).
      if (
        !isGrantedToBrand ||
        grant.persona.organizationId !== grant.ownerOrganizationId
      ) {
        continue;
      }
      // Every reference image of the granted character, not only the primary.
      const referenceIds = characterAssetIdsFromRow(grant.persona).filter(
        (id) => requested.includes(id),
      );
      if (referenceIds.length > 0) {
        idsByOwner.set(grant.ownerOrganizationId, [
          ...new Set([
            ...(idsByOwner.get(grant.ownerOrganizationId) ?? []),
            ...referenceIds,
          ]),
        ]);
      }
    }
    const granted: MediaDeliverySource[] = [];
    for (const [ownerOrganizationId, ids] of idsByOwner) {
      granted.push(
        ...(await runWithTenantContext(
          { organizationId: ownerOrganizationId },
          () => this.readSources(ownerOrganizationId, ids),
        )),
      );
    }
    return granted;
  }

  private requireRecordAccess(
    source: MediaDeliverySource | undefined,
    scope: MediaDeliveryScope,
  ): asserts source is MediaDeliverySource {
    if (!source || !hasMediaRecordAccess(source, scope)) {
      throw new NotFoundException('Media is unavailable');
    }
  }

  private grant(
    ingredientId: string,
    storageKey: string,
    purpose: MediaDeliveryGrant['purpose'],
  ): MediaDeliveryGrant {
    requireStoredMediaKey({ s3Key: storageKey });
    if (
      isCloudDeployment() &&
      this.config.isAuthorizedMediaDeliveryEnabled &&
      !this.config.isCdnSigningEnabled
    ) {
      throw new ServiceUnavailableException(
        'Authorized media signing is unavailable',
      );
    }
    const url = this.urls.buildUrl(storageKey);
    return {
      expiresAt: this.config.mediaUrlConfig.signing
        ? new Date(
            Date.now() + this.config.mediaUrlConfig.signing.ttlSeconds * 1000,
          ).toISOString()
        : null,
      id: ingredientId,
      purpose,
      state: 'READY',
      url,
    };
  }

  /**
   * Grants for list projections must be per-item safe: one malformed key or a
   * signing failure never fails the batch. The item degrades to FAILED, which
   * the client renders as an unavailable preview, and the cause is reported.
   */
  private safeGrant(
    source: Pick<MediaDeliverySource, 'id' | 'organizationId'>,
    resolveKey: () => string,
    purpose: MediaDeliveryGrant['purpose'],
  ): MediaDeliveryGrant {
    try {
      return this.grant(source.id, resolveKey(), purpose);
    } catch (error) {
      this.reportGrantFailure(error, source.id, source.organizationId, purpose);
      return this.unavailable(source.id, purpose, 'FAILED');
    }
  }

  private safeAssetUrl(
    assetId: string,
    organizationId: string,
    key: string,
  ): string | null {
    try {
      return this.grant(assetId, key, 'preview').url;
    } catch (error) {
      this.reportGrantFailure(error, assetId, organizationId, 'asset-preview');
      return null;
    }
  }

  /** True the first time `id` is skipped for `reason` in this process. */
  private shouldLogGrantSkip(id: string, reason: string): boolean {
    const key = `${reason}:${id}`;
    if (this.loggedGrantSkips.has(key)) return false;
    // Bounded: a repair job that fixes keys leaves entries nobody asks for.
    if (this.loggedGrantSkips.size >= MAX_LOGGED_GRANT_SKIPS)
      this.loggedGrantSkips.clear();
    this.loggedGrantSkips.add(key);
    return true;
  }

  private reportGrantFailure(
    error: unknown,
    id: string,
    organizationId: string | null,
    reason: string,
  ): void {
    // A stored key we refuse to sign is a data defect (the repair job's
    // input), not an outage: log it, but keep Sentry for real failures.
    if (error instanceof ForbiddenException) {
      // The same defective key is met again on every poll of the same list
      // (100,577 lines in 7 days), so say it once per ingredient and reason.
      if (this.shouldLogGrantSkip(id, reason)) {
        this.logger.warn('Media grant skipped: invalid stored key', {
          id,
          organizationId,
          reason,
        });
      }
      return;
    }
    if (this.reportMisconfiguration(reason)) return;
    Sentry.captureException(error, {
      tags: {
        component: 'authorized-media-url',
        organizationId: organizationId ?? 'unknown',
        reason,
      },
      extra: { id },
    });
  }

  /** Reports the issuer-without-signing misconfiguration once per process. */
  private reportMisconfiguration(reason: string): boolean {
    if (!isCloudDeployment()) return false;
    let isMisconfigured: boolean;
    try {
      isMisconfigured =
        this.config.isAuthorizedMediaDeliveryEnabled &&
        !this.config.isCdnSigningEnabled;
    } catch {
      // The config getters throw exactly when the issuer is enabled without
      // usable signing, which is the condition being reported.
      isMisconfigured = true;
    }
    if (!isMisconfigured) return false;
    if (!this.hasReportedMisconfiguration) {
      this.hasReportedMisconfiguration = true;
      this.logger.error(
        'Authorized media delivery is enabled but CDN signing is unusable',
        { reason },
      );
      Sentry.captureMessage(
        'Authorized media delivery is enabled but CDN signing is unusable',
        { level: 'error', tags: { component: 'authorized-media-url', reason } },
      );
    }
    return true;
  }

  /**
   * The retention sweep deletes a video's file but keeps its key on the row, so
   * a grant minted from that key points at a missing object and the CDN answers
   * 403 (#9975). An expired file has no preview: the client shows its expired
   * notice from `storageExpiredAt`.
   */
  private previewGrant(source: MediaDeliverySource): MediaDeliveryGrant {
    if (source.storageExpiredAt) {
      return this.unavailable(source.id, 'preview', 'FAILED');
    }
    if (isPendingMediaSource(source)) {
      return this.unavailable(source.id, 'preview', 'PENDING');
    }
    return this.withThumbnailGrant(
      source,
      this.safeGrant(source, () => requireStoredMediaKey(source), 'preview'),
    );
  }

  private unavailable(
    id: string,
    purpose: MediaDeliveryGrant['purpose'],
    state: MediaDeliveryGrant['state'],
  ): MediaDeliveryGrant {
    return { expiresAt: null, id, purpose, state, url: null };
  }

  /**
   * Preview grants for a platform operator reading across organizations.
   *
   * `projectIngredients` only sees the pinned organization, so in the admin
   * "All Organizations" views every other tenant's asset came back with no URL
   * and rendered "Preview unavailable". Ids it did not resolve are read across
   * organizations and granted here, with no record-level gate: a platform
   * operator is not scoped to an owner, brand or visibility.
   *
   * The caller MUST have verified the platform-admin role; this method does
   * not and never receives a client-supplied organization.
   */
  async projectIngredientsForPlatformAdmin(
    scope: MediaDeliveryScope,
    ingredientIds: readonly string[],
  ): Promise<MediaResourceProjection[]> {
    const own = await this.projectIngredients(scope, ingredientIds);
    const resolved = new Set(own.map((projection) => projection.ingredientId));
    const unresolved = [...new Set(ingredientIds)].filter(
      (id) => !resolved.has(id),
    );
    if (unresolved.length === 0) return own;
    const foreign = await this.readSourcesAcrossOrganizations(unresolved);
    return [...own, ...foreign.map((source) => this.projectSource(source))];
  }

  private async readSourcesAcrossOrganizations(
    ingredientIds: readonly string[],
  ): Promise<MediaDeliverySource[]> {
    const sources: MediaDeliverySource[] = [];
    for (let index = 0; index < ingredientIds.length; index += 500) {
      sources.push(
        ...(await crossOrgUnsafe(() =>
          // tenant-scope-ignore: platform-admin operator view; callers verify the platform-admin role and only ids already in the response are read.
          this.prisma.ingredient.findMany({
            select: MEDIA_DELIVERY_SOURCE_SELECT,
            where: {
              id: { in: ingredientIds.slice(index, index + 500) },
              isDeleted: false,
            },
          }),
        )),
      );
    }
    return sources;
  }

  invalidateIngredientMetadata = (orgId: string, id: string) =>
    this.signingCache.sources.delete(orgId, id);
  invalidateAssetMetadata = (orgId: string, id: string) =>
    this.signingCache.assets.delete(orgId, id);

  private async readCached(orgId: string, ids: readonly string[]) {
    if (!orgId) throw new ForbiddenException('An organization is required');
    const unique = [...new Set(ids)];
    if (unique.length === 0) return [];
    const now = Date.now();
    const cache = this.signingCache.sources;
    const { hits, missing } = cache.partition(orgId, unique, now);
    if (missing.length === 0) return hits;
    const fetched = await this.readPostMediaSources(orgId, missing);
    for (const row of fetched) {
      if (row.organizationId === orgId && row.s3Key && !row.storageExpiredAt)
        cache.set(orgId, row.id, row, now);
    }
    return [...hits, ...fetched];
  }

  private fetchAssets(parentOrgId: string, ids: string[]) {
    return this.prisma.asset.findMany({
      select: {
        category: true,
        cloudObjectKey: true,
        id: true,
        parentBrandId: true,
        parentType: true,
        userId: true,
      },
      where: { id: { in: ids }, isDeleted: false, parentOrgId },
    });
  }

  private withThumbnailGrant(
    source: MediaDeliverySource,
    grant: MediaDeliveryGrant,
  ): MediaDeliveryGrant {
    if (grant.state !== 'READY' || !source.thumbnailKey) return grant;
    try {
      const key = requireStoredMediaKey({ s3Key: source.thumbnailKey });
      const thumbnailUrl = this.grant(source.id, key, 'preview').url;
      return thumbnailUrl ? { ...grant, thumbnailUrl } : grant;
    } catch (error) {
      this.reportGrantFailure(
        error,
        source.id,
        source.organizationId,
        'preview-thumbnail',
      );
      return grant;
    }
  }
}

type CachedAsset = Awaited<
  ReturnType<AuthorizedMediaUrlService['fetchAssets']>
>[number];

const createSigningCache = () => ({
  assets: createTenantTtlCache<CachedAsset>(),
  sources: createTenantTtlCache<MediaDeliverySource>(),
});

function resolveAssetStorageKey(asset: CachedAsset): string | null {
  const folder =
    asset.parentType === AssetParent.BRAND
      ? BRAND_IDENTITY_FOLDERS[asset.category]
      : undefined;
  return trustedAssetKey(
    asset.cloudObjectKey || (folder ? `${folder}/${asset.id}` : null),
  );
}

const BRAND_IDENTITY_FOLDERS: Partial<Record<AssetCategory, string>> = {
  [AssetCategory.BANNER]: 'banners',
  [AssetCategory.LOGO]: 'logos',
};
const BRAND_IDENTITY_CATEGORIES = Object.keys(
  BRAND_IDENTITY_FOLDERS,
) as AssetCategory[];

function trustedAssetKey(key: string | null): string | null {
  if (
    !key ||
    HTTP_PROTOCOL_PREFIX_PATTERN.test(key) ||
    key.startsWith('/') ||
    key.includes('\\') ||
    key.split('/').some((seg) => !seg || seg === '.' || seg === '..')
  )
    return null;
  return key;
}
