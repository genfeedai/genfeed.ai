import { randomBytes } from 'node:crypto';
import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import { isBootstrapCredentialWrite } from '@api/collections/brands/utils/brand-bootstrap-credentials.util';
import { networkAccountsWhere } from '@api/collections/brands/utils/genfeed-profile-channel.util';
import { runFencedLearningMutation } from '@api/collections/content-learning/services/learning-fenced-mutation.util';
import { OAUTH_STATE_TTL_MS } from '@api/collections/credentials/constants/oauth.constants';
import type {
  CredentialDocument,
  CredentialPatch,
  ExternalCredentialProfile,
  ResolveBrandAccountOptions,
} from '@api/collections/credentials/credential.types';
import type {
  ConditionalCredentialWriter,
  ServerCredentialStore,
} from '@api/collections/credentials/credentials.port';
import { CreateCredentialDto } from '@api/collections/credentials/dto/create-credential.dto';
import { UpdateCredentialDto } from '@api/collections/credentials/dto/update-credential.dto';
import { CredentialCryptoService } from '@api/collections/credentials/services/credential-crypto.service';
import {
  patchCredentialsWithLearning,
  prepareCredentialPatch,
  reconcileCredentialWithLearning,
  removeCredentialWithLearning,
} from '@api/collections/credentials/services/credential-learning-mutation.util';
import { ProviderAccountPurgeService } from '@api/collections/credentials/services/provider-account-purge.service';
import {
  connectedHandleWhere,
  refuseHiddenOnlyMatch,
} from '@api/collections/credentials/utils/connected-handle-match.util';
import { patchCredentialIfUnchanged } from '@api/collections/credentials/utils/credential-conditional-patch.util';
import {
  hashOAuthRequestToken,
  REAPED_PENDING_CREDENTIAL_DATA,
  requireCredentialRelationId,
} from '@api/collections/credentials/utils/credential-persistence.util';
import { emitCredentialConnectionSettled } from '@api/collections/credentials/utils/credential-profile-event.util';
import { createAndAttachCredentialTag } from '@api/collections/credentials/utils/credential-tag.util';
import {
  buildPendingOAuthFilter,
  claimedPendingOAuthFilter,
  claimPendingOAuthRow,
  toPendingOAuthCredential,
} from '@api/collections/credentials/utils/oauth-verify-claim.util';
import { isMirrorableAvatarUrl } from '@api/collections/credentials/utils/provider-placeholder-image.util';
import type { CreateTagDto } from '@api/collections/tags/dto/create-tag.dto';
import { retryTransactionStart } from '@api/collections/workflows/utils/serializable-retry.util';
import { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ValidationException } from '@api/exceptions/validation.exception';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import { assertUrlNotPrivate } from '@api/helpers/utils/ssrf/ssrf.util';
import { scopedWhere } from '@api/index';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  type BaseDocument,
  BaseService,
} from '@api/shared/services/base/base.service';
import type {
  PopulateInput,
  PrismaFilter,
} from '@api/shared/services/base/base-query-normalization.adapter';
import { paginatedQueryCacheTag } from '@api/shared/utils/query-cache/query-cache.util';
import {
  CredentialPlatform,
  FileInputType,
  fromPrismaCredentialPlatform,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { runHandledRawSql } from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';

export type { ResolveBrandAccountOptions } from '@api/collections/credentials/credential.types';

/** Reconnect intent lives on warmupSignals, never in the OAuth state nonce. */
const OAUTH_CONNECT_INTENT_STORAGE_KEY = 'oauthConnectIntent';

function readPlainRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Recover the reconnect-intent credential id stored on a pending credential, if any. */
export function extractReconnectCredentialIdFromWarmupSignals(
  warmupSignals: unknown,
): string | undefined {
  const intent = readPlainRecord(
    readPlainRecord(warmupSignals)[OAUTH_CONNECT_INTENT_STORAGE_KEY],
  );
  const candidate = intent.reconnectCredentialId;

  return typeof candidate === 'string' && candidate.trim().length > 0
    ? candidate
    : undefined;
}

/** Postgres reports a partial-unique collision as Prisma error P2002. */
function isUniqueConstraintViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

type CredentialUpsertFields = Partial<
  Omit<
    CreateCredentialDto,
    'brandId' | 'organizationId' | 'platform' | 'userId'
  >
>;

export interface OAuthCredentialScope {
  /** Set for an API key limited to some brands; only those rows match. */
  allowedBrandIds?: readonly string[];
  organizationId: string;
  userId: string;
}

export type PendingOAuthCredential = CredentialDocument & {
  brandId: string;
  organizationId: string;
  userId: string;
};

@Traced()
@Injectable()
export class CredentialsService
  extends BaseService<
    CredentialDocument,
    CreateCredentialDto,
    UpdateCredentialDto
  >
  implements ServerCredentialStore, ConditionalCredentialWriter
{
  constructor(
    public readonly prisma: PrismaService,
    public readonly logger: LoggerService,
    private readonly cryptoService: CredentialCryptoService,
    private readonly filesClientService: FilesClientService,
    private readonly providerAccountPurgeService: ProviderAccountPurgeService,
    private readonly eventEmitter: EventEmitter2,
    private readonly accessBootstrapCacheService: AccessBootstrapCacheService,
  ) {
    super(prisma, 'credential', logger);
  }

  /**
   * Access bootstrap brands embed a credential summary, so every write that
   * changes it (connect, disconnect, delete) drops the organization's cached
   * bootstrap — otherwise the agent sidebar serves the old list until expiry.
   */
  private async invalidateAccessBootstrap(
    organizationId: unknown,
  ): Promise<void> {
    if (typeof organizationId !== 'string' || !organizationId) {
      return;
    }
    await this.accessBootstrapCacheService.invalidateForOrganization(
      organizationId,
    );
  }

  protected override normalizeData(data: unknown): Record<string, unknown> {
    const normalized = super.normalizeData(data) as Record<string, unknown>;
    const { tagIds, ...credentialData } = normalized;

    if (tagIds === undefined) {
      return credentialData;
    }

    if (
      !Array.isArray(tagIds) ||
      tagIds.some((tagId) => typeof tagId !== 'string')
    ) {
      throw new TypeError('tagIds must be an array of entity IDs');
    }

    const normalizedTagIds = tagIds.map((tagId) => tagId.trim());

    if (normalizedTagIds.some((tagId) => tagId.length === 0)) {
      throw new TypeError('tagIds must contain non-empty entity IDs');
    }

    return {
      ...credentialData,
      tags: {
        set: [...new Set(normalizedTagIds)].map((id) => ({ id })),
      },
    };
  }

  /**
   * Prisma stores `credentials.platform` as SCREAMING enum labels.
   * Domain `ICredential.platform` / API JSON stay product-lowercase.
   */
  protected override normalizeDocument(document: unknown): CredentialDocument {
    const normalized = super.normalizeDocument(document) as Record<
      string,
      unknown
    >;
    if (typeof normalized.platform === 'string') {
      const domainPlatform = fromPrismaCredentialPlatform(normalized.platform);
      if (domainPlatform) {
        normalized.platform = domainPlatform;
      }
    }
    return normalized as unknown as CredentialDocument;
  }

  /**
   * Encrypt-on-write boundary. Every credential secret (access/refresh tokens
   * and token secrets) is encrypted here before it reaches the database — and
   * before `BaseService` logs the payload — so providers can persist tokens
   * without each having to remember to encrypt. Decryption stays explicit at
   * each read site (see `CredentialHelper.getDecryptedCredential`). The crypto
   * is idempotent, so values that arrive already encrypted are left untouched.
   */
  override async create(
    createDto: CreateCredentialDto,
    populate: PopulateInput = [],
  ): Promise<CredentialDocument> {
    const created = await super.create(
      this.cryptoService.encryptSecretFields(
        createDto as unknown as Record<string, unknown>,
      ) as unknown as CreateCredentialDto,
      populate,
    );
    await this.invalidateAccessBootstrap(created.organizationId);
    return created;
  }

  private learningMutationContext() {
    return {
      normalizeDocument: (row: unknown) => this.normalizeDocument(row),
      normalizeData: (data: unknown) => this.normalizeData(data),
      logger: this.logger,
    };
  }

  private async invalidateCredentialMutationCache(): Promise<void> {
    await this.cacheService?.invalidateByTags([
      this.collectionName,
      `collection:${this.collectionName}`,
      `query:${this.collectionName}`,
      paginatedQueryCacheTag(this.collectionName),
    ]);
  }

  override async patch(
    id: string,
    updateDto: Partial<UpdateCredentialDto> | Record<string, unknown>,
    populate: PopulateInput = [],
  ): Promise<CredentialDocument> {
    if (!id) throw new ValidationException('Document ID is required');
    if (!updateDto || typeof updateDto !== 'object')
      throw new ValidationException('Update data is required');
    const data = this.normalizeData(
      this.cryptoService.encryptSecretFields(
        updateDto as Record<string, unknown>,
      ),
    );
    const include = this.populateToInclude(populate) as
      | Prisma.CredentialInclude
      | undefined;
    const patch = await prepareCredentialPatch(
      this.prisma,
      this.learningMutationContext(),
      id,
      data as Prisma.CredentialUncheckedUpdateInput,
      include,
    );
    const updated = await retryTransactionStart(() =>
      runFencedLearningMutation(this.prisma, patch),
    );
    await this.invalidateCredentialMutationCache();
    if (isBootstrapCredentialWrite(updateDto))
      await this.invalidateAccessBootstrap(updated.organizationId);
    return updated;
  }

  /** Writes `update` only while `updatedAt` is still what the caller read. */
  patchIfUnchanged(
    id: string,
    organizationId: string,
    expectedUpdatedAt: Date,
    update: CredentialPatch,
  ): Promise<boolean> {
    return patchCredentialIfUnchanged(
      this,
      id,
      organizationId,
      expectedUpdatedAt,
      update,
    );
  }

  override async patchAll(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
  ): Promise<{ modifiedCount: number }> {
    if (!filter || typeof filter !== 'object')
      throw new ValidationException('Filter criteria are required');
    if (!update || typeof update !== 'object')
      throw new ValidationException('Update data is required');
    const data = this.normalizeData(
      this.cryptoService.encryptSecretFields(update),
    );
    const where = this.withSoftDeleteFilter(
      this.normalizeWhere(filter),
      filter,
    ) as Prisma.CredentialWhereInput;
    const result = await this.prisma.$transaction((tx) =>
      patchCredentialsWithLearning(
        tx,
        this.learningMutationContext(),
        where,
        data as Prisma.CredentialUncheckedUpdateInput,
      ),
    );
    if (result.modifiedCount > 0) {
      await this.invalidateCredentialMutationCache();
      if (isBootstrapCredentialWrite(update))
        for (const organizationId of result.affectedOrganizationIds)
          await this.invalidateAccessBootstrap(organizationId);
    }
    return { modifiedCount: result.modifiedCount };
  }

  /** YouTube channels stay in the Genfeed app: outside callers are refused. */
  override async findOne(
    params: PrismaFilter,
    populate: PopulateInput = [],
  ): Promise<CredentialDocument | null> {
    const credential = await super.findOne(params, populate);
    if (credential) assertPlatformAvailable(credential.platform);
    return credential;
  }

  override async findOneSelect<
    K extends keyof (CredentialDocument & BaseDocument) & string,
  >(
    params: PrismaFilter,
    select: Record<K, true>,
  ): Promise<Pick<CredentialDocument & BaseDocument, K> | null> {
    const credential = await super.findOneSelect(params, {
      ...select,
      platform: true,
    });
    if (credential) assertPlatformAvailable(credential.platform);
    return credential;
  }

  override async remove(id: string): Promise<CredentialDocument | null> {
    if (!id) throw new ValidationException('Document ID is required');
    const removed = await runFencedLearningMutation(this.prisma, (tx, scope) =>
      removeCredentialWithLearning(
        tx,
        this.learningMutationContext(),
        id,
        scope,
      ),
    );
    if (removed) await this.invalidateCredentialMutationCache();
    await this.invalidateAccessBootstrap(removed?.organizationId);
    return removed;
  }

  /**
   * Atomically merge top-level keys into `warmupSignals` (Postgres `jsonb ||`).
   *
   * Several writers share this column — account-health assessments, TikTok
   * token refreshes, and authorized-signal snapshot persistence — each owning
   * distinct top-level keys. A read-modify-write `patch` replaces the whole
   * object and silently drops keys written concurrently by another writer, so
   * every partial `warmupSignals` write must go through this merge instead.
   */
  async mergeWarmupSignals(
    id: string,
    organizationId: string,
    signals: Record<string, unknown>,
  ): Promise<void> {
    await runHandledRawSql(
      'checked-records',
      () => this.prisma.$executeRaw`
      UPDATE "credentials"
      SET "warmupSignals" = COALESCE("warmupSignals", '{}'::jsonb) || ${JSON.stringify(signals)}::jsonb,
          "updatedAt" = NOW()
      WHERE "id" = ${id}
        AND "organizationId" = ${organizationId}
        AND "isDeleted" = false
    `,
    );
  }

  countConnected(organizationId: string, brandId?: string): Promise<number> {
    return this.prisma.credential.count({
      where: scopedWhere(organizationId, networkAccountsWhere(brandId)),
    });
  }

  /** Connected accounts that use exactly this handle; several may. */
  async findConnectedByHandle(
    handle: string,
    organizationId: string,
  ): Promise<CredentialDocument[]> {
    return refuseHiddenOnlyMatch(
      await this.find(
        scopedWhere(organizationId, connectedHandleWhere(handle)),
      ),
    );
  }

  /**
   * Irreversibly remove provider-derived identity and connection material after
   * an authenticated provider deauthorization or data-deletion callback.
   *
   * Delegates to `ProviderAccountPurgeService` (a self-contained transaction
   * that only needs `prisma`); kept as a `CredentialsService` method since
   * every existing caller already reaches this cross-tenant purge through
   * the credentials store. See that service for the full contract.
   */
  purgeProviderAccount(
    platform: CredentialPlatform,
    externalId: string,
  ): Promise<number> {
    return this.providerAccountPurgeService.purgeProviderAccount(
      platform,
      externalId,
    );
  }

  /**
   * Provision a fresh, unidentified credential for an in-flight connection.
   *
   * Connect deliberately does not look at the accounts this brand already holds
   * on the platform. Which account is being authorized is decided later, inside
   * the provider's own consent screen, so any row chosen here would be a guess —
   * and the old guess ("the one existing row") overwrote a working account's
   * tokens before the operator had even chosen, including when they abandoned
   * the consent screen. Identity is resolved after the callback, by
   * `updateExternalProfile`.
   */
  async createPendingForBrand(
    brand: {
      id: string;
      organizationId: string;
      [key: string]: unknown;
    },
    userId: string,
    platform: CredentialPlatform,
    fields: CredentialUpsertFields = {},
  ): Promise<CredentialDocument> {
    const brandId = requireCredentialRelationId(brand.id, 'brandId');
    const organizationId = requireCredentialRelationId(
      brand.organizationId,
      'organizationId',
    );
    const credentialUserId = requireCredentialRelationId(userId, 'userId');

    await this.reapStalePendingCredentials(
      brandId,
      organizationId,
      credentialUserId,
      platform,
    );

    return this.create({
      ...fields,
      brandId,
      externalId: null,
      isConnected: false,
      isDeleted: false,
      organizationId,
      platform,
      userId: credentialUserId,
    } as unknown as CreateCredentialDto);
  }

  /**
   * Retire the caller's own abandoned connect attempts for this brand and
   * platform so they cannot accumulate. Only rows that never reached the
   * provider callback qualify: unidentified, unconnected, and older than the
   * OAuth state TTL.
   */
  private async reapStalePendingCredentials(
    brandId: string,
    organizationId: string,
    userId: string,
    platform: CredentialPlatform,
  ): Promise<void> {
    const prismaPlatform = toPrismaCredentialPlatform(platform);

    if (!prismaPlatform) {
      return;
    }

    await this.prisma.credential.updateMany({
      data: REAPED_PENDING_CREDENTIAL_DATA,
      where: {
        brandId,
        externalId: null,
        // A lapsed ads-only Facebook login has a name; an attempt never does.
        externalName: null,
        isConnected: false,
        isDeleted: false,
        organizationId,
        platform: prismaPlatform,
        updatedAt: { lt: new Date(Date.now() - OAUTH_STATE_TTL_MS) },
        userId,
      },
    });
  }

  /**
   * Every live connected account this brand holds on a platform, oldest first.
   *
   * Callers that act *as* an account take an explicit credential id. Callers
   * that publish *for* a brand fan out over this list — resolving a single
   * account from brand + platform alone is a silent wrong-account defect once a
   * brand runs more than one.
   */
  async findConnectedAccounts(
    organizationId: string,
    brandId: string,
    platform: CredentialPlatform,
  ): Promise<CredentialDocument[]> {
    const accounts = await this.find({
      brandId,
      isConnected: true,
      organizationId,
      platform,
    });

    return CredentialsService.oldestFirst(accounts);
  }

  /**
   * Oldest first — the tie-break that makes "the brand's default account"
   * deterministic instead of "whatever row the database returned".
   */
  private static oldestFirst(
    accounts: CredentialDocument[],
  ): CredentialDocument[] {
    return [...accounts].sort(
      (first, second) =>
        new Date(first.createdAt ?? 0).getTime() -
        new Date(second.createdAt ?? 0).getTime(),
    );
  }

  /**
   * The one account a brand-scoped operation should act as on a platform.
   *
   * An explicit `credentialId` always wins and is verified to belong to this
   * brand and platform — an id from another brand, tenant, or platform resolves
   * to nothing rather than to a neighbour's account. Without one this falls
   * back to the brand's *oldest* connected account so the choice is at least
   * deterministic, and warns whenever that fallback had more than one row to
   * choose from: an implicit pick is a wrong-account defect waiting for the
   * brand to connect its second handle.
   *
   * Callers that already hold the account — publishers reading
   * `PublishContext.credential`, anything addressing a credential by id — must
   * use it directly instead of calling this.
   */
  async resolveBrandAccount(
    options: ResolveBrandAccountOptions,
  ): Promise<CredentialDocument | null> {
    const {
      brandId,
      credentialId,
      isDisconnectedIncluded = false,
      organizationId,
      platform,
    } = options;

    if (credentialId) {
      const named = await this.findOne({ id: credentialId, organizationId });

      if (!named) {
        return null;
      }

      if (
        named.brandId !== brandId ||
        fromPrismaCredentialPlatform(named.platform) !== platform
      ) {
        this.logger.warn(
          `${CredentialsService.name} credential ${credentialId} does not belong to this brand on ${platform}`,
          { brandId, credentialId, organizationId, platform },
        );
        return null;
      }

      return named;
    }

    const allAccounts = isDisconnectedIncluded
      ? await this.findBrandAccounts(organizationId, brandId, platform)
      : await this.findConnectedAccounts(organizationId, brandId, platform);
    // A row with no externalId was never resolved to a specific account (an
    // abandoned multi-account selection, or a pending row mid-OAuth) — it has
    // nothing this call could correctly act "as", so it can never be the
    // implicit default even if it is otherwise the oldest row.
    const accounts = allAccounts.filter((candidate) =>
      Boolean(candidate.externalId),
    );
    const account = accounts[0] ?? null;

    if (accounts.length > 1 && account) {
      this.logger.warn(
        `${CredentialsService.name} resolved a brand default because no credential id was supplied and the brand holds ${accounts.length} ${platform} accounts`,
        {
          brandId,
          credentialId: account.id,
          organizationId,
          platform,
        },
      );
    }

    return account;
  }

  /**
   * Every live account row this brand holds on a platform, connected or not,
   * oldest first. Reconnect and token-repair paths read this; publishing reads
   * `findConnectedAccounts`.
   */
  async findBrandAccounts(
    organizationId: string,
    brandId: string,
    platform: CredentialPlatform,
  ): Promise<CredentialDocument[]> {
    const accounts = await this.find({ brandId, organizationId, platform });

    return CredentialsService.oldestFirst(accounts);
  }

  /**
   * Start an OAuth connection with an opaque, credential-bound CSRF nonce.
   * Provider callbacks receive no tenant identifiers they can tamper with;
   * the pending credential remains the authoritative source of scope.
   */
  async beginOAuthForBrand(
    brand: {
      id: string;
      organizationId: string;
      [key: string]: unknown;
    },
    userId: string,
    platform: CredentialPlatform,
    fields: CredentialUpsertFields = {},
    reconnectCredentialId?: string,
  ): Promise<{ credential: CredentialDocument; state: string }> {
    const state = randomBytes(32).toString('base64url');
    const brandId = requireCredentialRelationId(brand.id, 'brandId');
    const organizationId = requireCredentialRelationId(
      brand.organizationId,
      'organizationId',
    );
    const credentialUserId = requireCredentialRelationId(userId, 'userId');

    if (reconnectCredentialId) {
      const existing = await this.findOne({
        brandId,
        id: reconnectCredentialId,
        isDeleted: false,
        organizationId,
        platform,
        userId: credentialUserId,
      });
      if (existing && !existing.isConnected) {
        await this.patch(existing.id, {
          ...fields,
          oauthState: state,
        });
        return {
          credential: { ...existing, oauthState: state },
          state,
        };
      }
    }

    const credential = await this.createPendingForBrand(
      brand,
      userId,
      platform,
      {
        ...fields,
        oauthState: state,
        ...(reconnectCredentialId
          ? {
              warmupSignals: {
                [OAUTH_CONNECT_INTENT_STORAGE_KEY]: { reconnectCredentialId },
              },
            }
          : {}),
      } as unknown as CredentialUpsertFields,
    );

    return { credential, state };
  }

  /**
   * Attach an OAuth 1.0a request-token pair to its pending credential.
   *
   * The tokens pass through the centralized encrypt-on-write boundary. A
   * one-way hash remains queryable for the provider callback without making
   * either temporary secret searchable in plaintext.
   */
  async attachOAuth1RequestToken(
    credentialId: string,
    platform: CredentialPlatform,
    scope: OAuthCredentialScope,
    oauthToken: string,
    oauthTokenSecret: string,
  ): Promise<void> {
    const { modifiedCount } = await this.patchAll(
      {
        id: credentialId,
        isConnected: false,
        organizationId: requireCredentialRelationId(
          scope.organizationId,
          'organizationId',
        ),
        platform,
        userId: requireCredentialRelationId(scope.userId, 'userId'),
      },
      {
        oauthToken,
        oauthTokenHash: hashOAuthRequestToken(oauthToken),
        oauthTokenSecret,
      },
    );

    if (modifiedCount !== 1) {
      throw new NotFoundException('Pending credential', credentialId);
    }
  }

  /** Resolve a pending OAuth nonce within the authenticated tenant scope. */
  async findPendingOAuthCredential(
    state: string,
    platform: CredentialPlatform,
    scope: OAuthCredentialScope,
  ): Promise<PendingOAuthCredential | null> {
    const filter = buildPendingOAuthFilter(state, platform, scope);

    return filter ? toPendingOAuthCredential(await this.findOne(filter)) : null;
  }

  /**
   * Take ownership of a pending OAuth connection: one conditional write moves
   * the row from its state to a claim marker, so of two verify requests for
   * the same state only one gets the row and may spend the single-use code.
   */
  async claimPendingOAuthCredential(
    state: string,
    platform: CredentialPlatform,
    scope: OAuthCredentialScope,
  ): Promise<PendingOAuthCredential | null> {
    const filter = buildPendingOAuthFilter(state, platform, scope);

    if (!filter || !(await claimPendingOAuthRow(this.prisma, filter))) {
      return null;
    }

    return toPendingOAuthCredential(
      await this.findOne(claimedPendingOAuthFilter(filter)),
    );
  }

  /**
   * Resolve an OAuth 1.0a callback through its provider-issued request token,
   * in whatever state its verify is: pending, claimed by a verify that is
   * still talking to the provider, or already settled. The lookup remains
   * TTL-bound and tenant/user scoped, preventing a token copied from another
   * session from attaching credentials across accounts.
   */
  async findOAuth1VerifyCredential(
    oauthToken: string,
    platform: CredentialPlatform,
    scope: OAuthCredentialScope,
  ): Promise<CredentialDocument | null> {
    if (typeof oauthToken !== 'string' || !oauthToken.trim()) {
      return null;
    }

    return this.findOne({
      ...brandRestrictionWhere(scope),
      oauthTokenHash: hashOAuthRequestToken(oauthToken),
      organizationId: requireCredentialRelationId(
        scope.organizationId,
        'organizationId',
      ),
      platform,
      updatedAt: { gte: new Date(Date.now() - OAUTH_STATE_TTL_MS) },
      userId: requireCredentialRelationId(scope.userId, 'userId'),
    });
  }

  /**
   * Create a credential-scoped tag and attach it atomically. The credential
   * lookup and relation write are both tenant-scoped so a leaked credential ID
   * cannot create or attach data in another organization.
   */
  createAndAttachTag(
    credentialId: string,
    organizationId: string,
    userId: string,
    createTagDto: CreateTagDto,
  ): Promise<CredentialDocument> {
    return createAndAttachCredentialTag(
      this.prisma,
      credentialId,
      organizationId,
      userId,
      createTagDto,
    );
  }

  /**
   * Persist an exchanged connection and settle which account it belongs to.
   *
   * One call rather than two so a verify cannot write tokens under one step and
   * identity under another, leaving a connected-but-unidentifiable row behind
   * when the second step fails.
   */
  async connectAccount(
    credentialId: string,
    organizationId: string,
    profile: ExternalCredentialProfile,
    connection: Record<string, unknown> = {},
  ): Promise<CredentialDocument> {
    return this.prepareConnectedAccount(
      credentialId,
      organizationId,
      profile,
      connection,
    );
  }

  /**
   * Persist public provider identity, mirror its avatar into Genfeed-owned
   * storage, and reconcile the row against the accounts this brand already
   * holds on the platform.
   *
   * This is the only place an `externalId` is assigned, which makes it the only
   * safe moment to settle account identity: the provider has just told us
   * *which* account was authorized, something connect could not know. A brand
   * may hold many accounts on one platform, so the answer decides whether this
   * connection is a reconnect of an existing account or a new one.
   *
   * OAuth remains successful when avatar import fails; in that case the
   * previous S3 avatar is preserved and the UI uses its fallback.
   */
  async updateExternalProfile(
    credentialId: string,
    organizationId: string,
    profile: ExternalCredentialProfile,
  ): Promise<CredentialDocument> {
    return this.prepareConnectedAccount(credentialId, organizationId, profile);
  }

  /**
   * Persist a login the provider bound to no account: it reads ads as the
   * person and has no channel, so `externalId` stays empty. A row that already
   * holds another account is refused, because clearing it would lose a channel.
   */
  async connectWithoutAccount(
    credentialId: string,
    organizationId: string,
    person: { id: string; name: string },
    connection: Record<string, unknown>,
  ): Promise<CredentialDocument> {
    const credential = await this.findOne({ id: credentialId, organizationId });

    if (!credential) {
      throw new Error(`Credential ${credentialId} not found`);
    }
    if (credential.externalId && credential.externalId !== person.id) {
      throw new ValidationException(
        'This connection already holds an account. Connect again to add another login.',
      );
    }

    return this.patch(credential.id, {
      ...connection,
      externalId: null,
      externalName: person.name || person.id,
      isConnected: true,
    });
  }

  private async prepareConnectedAccount(
    credentialId: string,
    organizationId: string,
    profile: ExternalCredentialProfile,
    connection: Record<string, unknown> = {},
  ): Promise<CredentialDocument> {
    const credential = await this.findOne({
      id: credentialId,
      organizationId: organizationId,
    });

    if (!credential) {
      throw new Error(`Credential ${credentialId} not found`);
    }

    const update: Record<string, string | null> = {};

    // `undefined` means "the provider didn't tell us, leave the column as
    // is"; an explicit `null` means "this provider has no handle for this
    // account" and clears a previously-persisted value, so a reconnect heals
    // a row a past bug wrote wrong (see #4695 handle audit) instead of
    // leaving the stale value in place forever.
    if (profile.handle !== undefined) {
      update.externalHandle = profile.handle;
    }
    if (profile.id) {
      update.externalId = profile.id;
    }
    if (profile.name) {
      update.externalName = profile.name;
    }

    if (isMirrorableAvatarUrl(profile.avatarUrl)) {
      try {
        const parsedAvatarUrl = new URL(profile.avatarUrl);
        if (!['http:', 'https:'].includes(parsedAvatarUrl.protocol)) {
          throw new Error('Credential avatar URL must use http or https');
        }
        assertUrlNotPrivate(profile.avatarUrl);
        const metadata = await this.filesClientService.uploadToS3(
          `${credentialId}-${Date.now()}`,
          'social-avatars',
          {
            type: FileInputType.URL,
            url: profile.avatarUrl,
          },
        );

        if (metadata.publicUrl) {
          update.externalAvatar = metadata.publicUrl;
        }
      } catch (error: unknown) {
        this.logger.warn('Failed to import credential avatar', {
          credentialId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    const externalId =
      update.externalId ?? (credential.externalId as string | null) ?? null;

    if (!externalId) {
      // Persisting an unidentifiable account would recreate the ambiguity this
      // whole flow exists to remove: nothing downstream could tell it apart
      // from its siblings, and the next reconnect could not find it.
      throw new ValidationException(
        'The provider did not identify which account was authorized, so the connection was not saved. Please try connecting again.',
        'externalId',
      );
    }

    const connected = await this.reconcileConnectedAccount(
      credential,
      externalId,
      update,
      this.cryptoService.encryptSecretFields(this.normalizeData(connection)),
    );
    await this.invalidateAccessBootstrap(organizationId);
    emitCredentialConnectionSettled(this.eventEmitter, connected, profile);
    return connected;
  }

  /**
   * Settle `(brandId, platform, externalId)` into exactly one live credential.
   *
   * Same identity as an existing account → the incumbent survives with the new
   * connection merged in, so its id, posts, schedules, and warm-up history are
   * untouched and a reconnect stays idempotent. New identity → this row becomes
   * an additional account alongside its siblings.
   */
  private async reconcileConnectedAccount(
    credential: CredentialDocument,
    externalId: string,
    profileUpdate: Record<string, string | null>,
    connectionUpdate: Record<string, unknown>,
  ): Promise<CredentialDocument> {
    const organizationId = requireCredentialRelationId(
      credential.organizationId,
      'organizationId',
    );
    const settle = () =>
      runFencedLearningMutation(this.prisma, (tx, scope) =>
        reconcileCredentialWithLearning(
          tx,
          this.learningMutationContext(),
          {
            id: credential.id,
            organizationId,
            externalId,
            profileUpdate,
            connectionUpdate,
          },
          scope,
        ),
      );
    try {
      return await settle();
    } catch (error: unknown) {
      if (!isUniqueConstraintViolation(error)) {
        throw error;
      }
      return settle();
    }
  }
}
