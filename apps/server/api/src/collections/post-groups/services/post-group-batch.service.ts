import { assertReleaseLinksNotRepeated } from '@api/collections/post-groups/services/post-group-attachment-links.util';
import { PostGroupContractService } from '@api/collections/post-groups/services/post-group-contract.service';
import { PostGroupPersistenceService } from '@api/collections/post-groups/services/post-group-persistence.service';
import { PostGroupReadinessService } from '@api/collections/post-groups/services/post-group-readiness.service';
import { withMediaKinds } from '@api/collections/post-groups/services/post-group-release-media.util';
import { PostGroupsService } from '@api/collections/post-groups/services/post-groups.service';
import {
  readHeldRelease,
  readReleaseOutcome,
} from '@api/collections/posts/services/post-schedule-refusal.util';
import { readTikTokBookingOptions } from '@api/collections/posts/services/tiktok-booking-check.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { ApiKeyPublishingContext } from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { ReleaseStatus } from '@genfeedai/contracts';
import type { CreateReleaseGroupInput } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import {
  type IScheduledReleaseBatchChannel,
  type IScheduledReleaseBatchItemError,
  type IScheduledReleaseBatchMedia,
  type IScheduledReleaseBatchPost,
  type IScheduledReleaseBatchResult,
  SCHEDULED_RELEASE_BATCH_MAX,
} from '@genfeedai/contracts/interfaces';
import {
  isRecord,
  readNonBlankStringOrNull as readString,
} from '@genfeedai/utils/data/extract.util';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, HttpException, Injectable } from '@nestjs/common';

const FALLBACK_ERROR = 'This release could not be scheduled.';

function readIndex(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? value
    : null;
}

function readRecords(value: unknown): Record<string, unknown>[] {
  return (Array.isArray(value) ? value : []).filter(isRecord);
}

/** What makes two batch posts the same content, whatever channel they go to. */
function sameContentKey(
  release: Record<string, unknown>,
  brandIdOf: (release: Record<string, unknown>) => string | null,
): string {
  return JSON.stringify([
    brandIdOf(release),
    readString(release.campaignId),
    readString(release.title),
    readString(release.baseContent),
    readString(release.timezone),
    readString(release.status),
    readString(release.scheduledDate),
    readRecords(release.media).map((item) => [
      readString(item.assetId),
      readIndex(item.order),
    ]),
  ]);
}

/**
 * Batch posts that carry the same content, in position order. One account is
 * never twice in a group: a second post to the same account stays its own
 * release, as the caller asked.
 */
function groupBySameContent(
  accepted: readonly { index: number; release: Record<string, unknown> }[],
  brandIdOf: (release: Record<string, unknown>) => string | null,
): { index: number; release: Record<string, unknown> }[][] {
  const groups: {
    credentialIds: Set<string>;
    key: string;
    members: { index: number; release: Record<string, unknown> }[];
  }[] = [];
  for (const entry of accepted) {
    const key = sameContentKey(entry.release, brandIdOf);
    const credentialId =
      readString(readRecords(entry.release.targets)[0]?.credentialId) ?? '';
    const group = groups.find(
      (candidate) =>
        candidate.key === key && !candidate.credentialIds.has(credentialId),
    );
    if (group) {
      group.members.push(entry);
      group.credentialIds.add(credentialId);
    } else {
      groups.push({
        credentialIds: new Set([credentialId]),
        key,
        members: [entry],
      });
    }
  }
  return groups.map((group) => group.members);
}

/**
 * What a reviewer reads is what runs: a batch release is one post on one
 * channel, so a field the review page does not show cannot change what is
 * scheduled. Anything else is refused by name (#10134).
 */
function assertReviewable(release: unknown): void {
  if (!isRecord(release)) {
    throw new BadRequestException('Each release must be an object.');
  }
  const targets = readRecords(release.targets);
  if (!Array.isArray(release.targets) || targets.length !== 1) {
    throw new BadRequestException(
      'A batch release takes exactly one channel target. Send one release per channel.',
    );
  }
  const hasAttachments = (value: unknown) =>
    Array.isArray(value) && value.length > 0;
  const hiddenFields = [
    release.recurrence ? 'recurrence' : null,
    hasAttachments(release.attachments) ? 'attachments' : null,
    hasAttachments(targets[0].attachments) ? 'target attachments' : null,
    isRecord(targets[0].settings) && Object.keys(targets[0].settings).length > 0
      ? 'target settings'
      : null,
  ].filter((field): field is string => field !== null);
  if (hiddenFields.length > 0) {
    throw new BadRequestException(
      `A batch release cannot carry ${hiddenFields.join(', ')}: the review shows text, media, time, channel and account only. Schedule it on its own.`,
    );
  }
}

/** A release that schedules needs a time still ahead of `now`; a draft needs none. */
function assertFutureTimes(
  input: {
    scheduledDate?: string | null;
    targets: readonly { scheduledDate?: string | null }[];
  },
  isDraft: boolean,
  now: Date,
): void {
  if (isDraft) return;
  const times = [
    input.scheduledDate,
    ...input.targets.map((target) => target.scheduledDate),
  ].filter((value): value is string => Boolean(value));
  if (times.length === 0) {
    throw new BadRequestException('A scheduled release needs a scheduledDate.');
  }
  if (times.some((value) => new Date(value) <= now)) {
    throw new BadRequestException('The scheduled time has passed.');
  }
}

/** What a reviewer reads for a batch: its posts, and the brands they belong to. */
export interface BatchDescription {
  /** Brands the releases or their channels belong to. */
  brandIds: string[];
  brandLabel: string | null;
  posts: IScheduledReleaseBatchPost[];
}

/** The client-safe text of a failure: only HTTP exceptions carry any. */
function describeFailure(error: unknown): string | null {
  if (!(error instanceof HttpException)) return null;
  const response = error.getResponse();
  if (isRecord(response)) {
    if (typeof response.detail === 'string' && response.detail) {
      return response.detail;
    }
    if (typeof response.message === 'string' && response.message) {
      return response.message;
    }
  }
  return error.message || FALLBACK_ERROR;
}

/**
 * The positions of a batch to create, when the reviewer left some posts out
 * (#13003). Undefined creates them all. Each must be a distinct position in
 * the batch, and at least one must remain.
 */
export function readBatchIndexes(
  value: unknown,
  total: number,
): number[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    !value.every(
      (entry): entry is number =>
        Number.isSafeInteger(entry) && entry >= 0 && entry < total,
    ) ||
    new Set(value).size !== value.length
  ) {
    throw new BadRequestException(
      'indexes must list distinct positions of releases in this batch.',
    );
  }
  return [...value].sort((a, b) => a - b);
}

/**
 * Many releases in one request (#10134): the week an MCP client schedules
 * with one approval. Each release goes through the single-release rules, so a
 * bad one is named and the rest still go.
 */
@Traced()
@Injectable()
export class PostGroupBatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly contractService: PostGroupContractService,
    private readonly persistenceService: PostGroupPersistenceService,
    private readonly readinessService: PostGroupReadinessService,
    private readonly postGroupsService: PostGroupsService,
    private readonly mediaIssuer: AuthorizedMediaUrlService,
  ) {}

  /** Throws when the batch itself cannot be accepted (size, shape). */
  assertBatchShape(releases: unknown): asserts releases is unknown[] {
    if (!Array.isArray(releases) || releases.length === 0) {
      throw new BadRequestException('releases must be a non-empty array.');
    }
    if (releases.length > SCHEDULED_RELEASE_BATCH_MAX) {
      throw new BadRequestException(
        `A batch holds at most ${SCHEDULED_RELEASE_BATCH_MAX} releases.`,
      );
    }
  }

  /**
   * A key limited to some brands (#9130) may name only those. The key guard
   * reads brand ids from the top level of a request, so the ids inside
   * `releases[]` are checked here: a release's brand and the brand of every
   * channel account it posts to. Anything outside the list is reported as
   * missing, exactly like the guard does.
   */
  async assertBrandAccess(
    organizationId: string,
    releases: readonly unknown[],
    allowedBrandIds: readonly string[] | undefined,
  ): Promise<void> {
    if (!allowedBrandIds) return;
    const allowed = new Set(allowedBrandIds);
    const records = releases.map((release) =>
      isRecord(release) ? release : {},
    );
    const named = records.flatMap((release) =>
      [release.brandId, release.brand, release.brandIds]
        .flatMap((value) => (Array.isArray(value) ? value : [value]))
        .flatMap((value) => readString(value) ?? []),
    );
    const credentialIds = [
      ...new Set(
        records.flatMap((release) =>
          readRecords(release.targets).flatMap(
            (target) => readString(target.credentialId) ?? [],
          ),
        ),
      ),
    ];
    const credentials = credentialIds.length
      ? await this.prisma.credential.findMany({
          select: { brandId: true, id: true },
          where: scopedWhere(organizationId, { id: { in: credentialIds } }),
        })
      : [];
    const assetIds = [
      ...new Set(
        records.flatMap((release) =>
          readRecords(release.media).flatMap(
            (item) => readString(item.assetId) ?? [],
          ),
        ),
      ),
    ];
    const assets = assetIds.length
      ? await this.prisma.ingredient.findMany({
          select: { brandId: true },
          where: scopedWhere(organizationId, { id: { in: assetIds } }),
        })
      : [];
    const isOutside =
      assets.some((asset) => asset.brandId && !allowed.has(asset.brandId)) ||
      named.some((brandId) => !allowed.has(brandId)) ||
      credentials.some(
        (credential) => !credential.brandId || !allowed.has(credential.brandId),
      );
    if (isOutside) throw new NotFoundException('Brand');
  }

  /**
   * Checks every release without creating anything: its shape, channel rules,
   * connected credential, readiness and (when it schedules) a future time. One
   * entry per release that would be refused.
   */
  async validate(
    organizationId: string,
    releases: readonly unknown[],
    now: Date = new Date(),
  ): Promise<IScheduledReleaseBatchItemError[]> {
    const errors: IScheduledReleaseBatchItemError[] = [];
    for (const [index, release] of releases.entries()) {
      try {
        assertReviewable(release);
        const input = await this.validateOne(organizationId, release);
        assertFutureTimes(
          input,
          this.contractService.resolveCreateStatus(input) ===
            ReleaseStatus.DRAFT,
          now,
        );
      } catch (error) {
        errors.push({
          index,
          message: this.failureMessage(error, `validating release ${index}`),
        });
      }
    }
    return errors;
  }

  /**
   * Why a release sent on its own would be refused, or null when it can be
   * created. Creates nothing, so a person is never asked to confirm a release
   * that cannot be created (#11425).
   */
  async validateRelease(
    organizationId: string,
    release: unknown,
  ): Promise<string | null> {
    try {
      await this.validateOne(organizationId, release);
      return null;
    } catch (error) {
      return this.failureMessage(error, 'validating a release');
    }
  }

  /**
   * Creates the releases at `indexes` (all of them when omitted). Posts that
   * carry the same content (brand, campaign, title, text, media, status and
   * release time) on different channel accounts are one release with one
   * target per channel, so the Posts library shows one row for them instead of
   * one per network. The key of a release is `<keyBase>:N`, with N the lowest
   * position in it, so running the same batch twice returns the releases
   * already created instead of making duplicates.
   */
  async create(
    organizationId: string,
    userId: string,
    releases: readonly unknown[],
    options: {
      apiKeyContext?: ApiKeyPublishingContext;
      indexes?: readonly number[];
      keyBase: string;
    },
  ): Promise<IScheduledReleaseBatchResult> {
    const result: IScheduledReleaseBatchResult = { created: [], errors: [] };
    const indexes = options.indexes ?? releases.map((_, index) => index);
    const accepted: { index: number; release: Record<string, unknown> }[] = [];
    for (const index of indexes) {
      const release = releases[index];
      try {
        assertReviewable(release);
        // An approval can wait days: a time that was ahead at validation may not be now.
        const input = this.contractService.parseCreateInput(release);
        assertFutureTimes(
          input,
          this.contractService.resolveCreateStatus(input) ===
            ReleaseStatus.DRAFT,
          new Date(),
        );
        accepted.push({ index, release: release as Record<string, unknown> });
      } catch (error) {
        result.errors.push({
          index,
          message: this.failureMessage(error, `creating release ${index}`),
        });
      }
    }
    const credentialBrands = await this.credentialBrandIds(
      organizationId,
      accepted.map(({ release }) => release),
    );
    // The brand the release will belong to: the one it names, else its account's.
    const brandIdOf = (release: Record<string, unknown>): string | null =>
      readString(release.brandId) ??
      credentialBrands.get(
        readString(readRecords(release.targets)[0]?.credentialId) ?? '',
      ) ??
      null;
    for (const group of groupBySameContent(accepted, brandIdOf)) {
      const lead = group[0];
      try {
        const created = await this.postGroupsService.create(
          organizationId,
          userId,
          {
            ...lead.release,
            idempotencyKey: `${options.keyBase}:${lead.index}`,
            targets: group.flatMap(({ release }) =>
              readRecords(release.targets),
            ),
          },
          undefined,
          undefined,
          options.apiKeyContext,
        );
        for (const { index } of group) {
          result.created.push({ index, releaseId: created.id });
        }
      } catch (error) {
        const outcome = readReleaseOutcome(error);
        const held = readHeldRelease(error);
        for (const { index, release } of group) {
          const account = readString(
            readRecords(release.targets)[0]?.credentialId,
          );
          if (
            outcome?.approved.some((target) => target.credentialId === account)
          ) {
            result.created.push({ index, releaseId: outcome.releaseId });
            continue;
          }
          // The release exists, so its id goes with the reason: sending the
          // post again would make a second one.
          const targets = (held?.targets ?? []).filter(
            (target) => target.credentialId === account,
          );
          result.errors.push({
            ...(held && targets.length > 0
              ? { heldRelease: { ...held, targets } }
              : {}),
            index,
            message:
              outcome?.message ??
              this.failureMessage(error, `creating release ${index}`),
          });
        }
      }
    }
    result.created.sort((a, b) => a.index - b.index);
    result.errors.sort((a, b) => a.index - b.index);
    return result;
  }

  private async credentialBrandIds(
    organizationId: string,
    releases: readonly Record<string, unknown>[],
  ): Promise<Map<string, string>> {
    const credentialIds = [
      ...new Set(
        releases.flatMap((release) =>
          readRecords(release.targets).flatMap(
            (target) => readString(target.credentialId) ?? [],
          ),
        ),
      ),
    ];
    if (credentialIds.length === 0) return new Map();
    const credentials = await this.prisma.credential.findMany({
      select: { brandId: true, id: true },
      where: scopedWhere(organizationId, { id: { in: credentialIds } }),
    });
    return new Map(
      credentials.flatMap((credential) =>
        credential.brandId
          ? [[credential.id, credential.brandId] as const]
          : [],
      ),
    );
  }

  /**
   * Every release as a reviewer reads it: the text a channel publishes, its
   * time, the channel account and the media in slide order, with media and
   * account names resolved inside the organization. Media links are the ones
   * `userId`, the reviewer, may open.
   */
  async describe(
    organizationId: string,
    userId: string,
    releases: readonly unknown[],
  ): Promise<BatchDescription> {
    const records = releases.map((release) =>
      isRecord(release) ? release : {},
    );
    const credentialIds = [
      ...new Set(
        records.flatMap((release) =>
          readRecords(release.targets).flatMap((target) => {
            const id = readString(target.credentialId);
            return id ? [id] : [];
          }),
        ),
      ),
    ];
    const assetIds = [
      ...new Set(
        records.flatMap((release) =>
          readRecords(release.media).flatMap((item) => {
            const id = readString(item.assetId);
            return id ? [id] : [];
          }),
        ),
      ),
    ];
    const [credentials, ingredients] = await Promise.all([
      credentialIds.length
        ? this.prisma.credential.findMany({
            select: {
              brandId: true,
              externalHandle: true,
              externalName: true,
              id: true,
            },
            where: scopedWhere(organizationId, { id: { in: credentialIds } }),
          })
        : [],
      assetIds.length
        ? this.prisma.ingredient.findMany({
            select: { category: true, cdnUrl: true, id: true },
            where: scopedWhere(organizationId, { id: { in: assetIds } }),
          })
        : [],
    ]);
    const credentialsById = new Map(credentials.map((c) => [c.id, c]));
    const ingredientsById = new Map(ingredients.map((i) => [i.id, i]));
    const brandIds = [
      ...new Set([
        ...records.flatMap((release) => readString(release.brandId) ?? []),
        ...credentials.flatMap((credential) => credential.brandId ?? []),
      ]),
    ];
    const brands = brandIds.length
      ? await this.prisma.brand.findMany({
          select: { id: true, label: true },
          where: scopedWhere(organizationId, { id: { in: brandIds } }),
        })
      : [];
    const leadBrandId = readString(records[0]?.brandId) ?? brandIds[0];
    const mediaUrls = await this.resolveMediaUrls(
      { organizationId, userId },
      records.map((release) => ({
        assetIds: readRecords(release.media).flatMap(
          (item) => readString(item.assetId) ?? [],
        ),
        brandId:
          readString(release.brandId) ??
          credentialsById.get(
            readString(readRecords(release.targets)[0]?.credentialId) ?? '',
          )?.brandId ??
          undefined,
      })),
      ingredients,
    );
    const posts = records.map((release, index): IScheduledReleaseBatchPost => {
      const channels = readRecords(release.targets).map(
        (target): IScheduledReleaseBatchChannel => {
          const credential = credentialsById.get(
            readString(target.credentialId) ?? '',
          );
          return {
            accountHandle: credential?.externalHandle ?? null,
            accountLabel: credential?.externalName ?? null,
            platform: readString(target.platform) ?? '',
            scheduledAt:
              readString(target.scheduledDate) ??
              readString(release.scheduledDate),
            text:
              readString(target.caption) ??
              readString(release.baseContent) ??
              '',
            timezone:
              readString(target.timezone) ?? readString(release.timezone),
          };
        },
      );
      const lead: IScheduledReleaseBatchChannel = channels[0] ?? {
        accountHandle: null,
        accountLabel: null,
        platform: '',
        scheduledAt: readString(release.scheduledDate),
        text: readString(release.baseContent) ?? '',
        timezone: readString(release.timezone),
      };
      const media = readRecords(release.media)
        .flatMap((item, position): IScheduledReleaseBatchMedia[] => {
          const ingredient = ingredientsById.get(
            readString(item.assetId) ?? '',
          );
          if (!ingredient) return [];
          return [
            {
              assetId: ingredient.id,
              kind: String(ingredient.category).toLowerCase().includes('video')
                ? 'video'
                : 'image',
              order: readIndex(item.order) ?? position,
              url: mediaUrls[index]?.get(ingredient.id) ?? null,
            },
          ];
        })
        .sort((a, b) => a.order - b.order);
      return {
        ...lead,
        channels,
        error: null,
        index,
        isRemoved: false,
        media,
        releaseId: null,
        title: readString(release.title) ?? '',
      };
    });
    return {
      brandIds,
      brandLabel:
        brands.find((brand) => brand.id === leadBrandId)?.label ??
        brands[0]?.label ??
        null,
      posts,
    };
  }

  /**
   * The link of each post's media, by asset id. Private cloud media has no
   * public address, so each link is signed for the reviewer in the post's
   * brand; an asset they may not open gets none.
   */
  private async resolveMediaUrls(
    scope: { organizationId: string; userId: string },
    posts: readonly { assetIds: string[]; brandId: string | undefined }[],
    ingredients: readonly { cdnUrl: string | null; id: string }[],
  ): Promise<ReadonlyMap<string, string | null>[]> {
    if (!this.mediaIssuer.isEnabled) {
      const urls = new Map(ingredients.map((item) => [item.id, item.cdnUrl]));
      return posts.map(() => urls);
    }
    return Promise.all(
      posts.map(async ({ assetIds, brandId }) => {
        const projections = await this.mediaIssuer.projectIngredients(
          { ...scope, brandId },
          assetIds,
        );
        return new Map(
          projections.map(({ grant, ingredientId }) => [
            ingredientId,
            grant.url ?? null,
          ]),
        );
      }),
    );
  }

  /** The checks creation makes, for one release. Returns the parsed release. */
  private async validateOne(
    organizationId: string,
    release: unknown,
  ): Promise<CreateReleaseGroupInput> {
    const input = await withMediaKinds(
      this.prisma,
      organizationId,
      this.contractService.parseCreateInput(release),
    );
    assertReleaseLinksNotRepeated(input);
    const status = this.contractService.resolveCreateStatus(input);
    const isDraft = status === ReleaseStatus.DRAFT;
    const credentials = await this.persistenceService.resolveCredentials(
      this.prisma,
      organizationId,
      input.targets,
    );
    const brandId = await this.persistenceService.resolveBrandId(
      this.prisma,
      organizationId,
      input.brandId,
      credentials,
    );
    // The same check creation makes, so a campaign outside this brand is named
    // before the approval is queued, not as a creation error after it.
    if (input.campaignId) {
      await this.persistenceService.assertCampaignScope(
        this.prisma,
        organizationId,
        input.campaignId,
        brandId,
      );
    }
    const readiness = await this.readinessService.resolveForCredentials(
      this.prisma,
      organizationId,
      input.targets.map((target) => target.credentialId),
    );
    if (!isDraft)
      await this.readinessService.tiktokAudience.refreshForBooking(
        organizationId,
        input.targets.map((target) => target.credentialId),
      );
    const tiktokOptionsFor = await readTikTokBookingOptions(
      this.prisma,
      organizationId,
      isDraft ? [] : input.targets,
    );
    for (const target of input.targets) {
      const validation = this.contractService.validateTarget(
        input,
        target,
        isDraft ? 'draft' : 'scheduled',
        tiktokOptionsFor(target).tiktokPrivacyOptions,
      );
      if (!validation.valid && !isDraft) {
        throw this.contractService.invalidTargetException(target, validation);
      }
      if (!isDraft) {
        this.readinessService.assertSchedulable(
          target,
          readiness.get(target.credentialId),
        );
      }
    }
    // Refuses media this organization may not attach.
    await this.persistenceService.resolveTargetCategory(
      this.prisma,
      organizationId,
      input.media,
    );
    return input;
  }

  private failureMessage(error: unknown, action: string): string {
    const message = describeFailure(error);
    if (message !== null) return message;
    this.logger.error(`Batch release failed while ${action}`, {
      error: error instanceof Error ? error.stack : String(error),
    });
    return FALLBACK_ERROR;
  }
}
