import { resolveBrandPolicyDraftFormat } from '@api/services/brand-publish-policy/brand-publish-policy.service';
import { BrandedPublishHoldService } from '@api/services/branded-text-generation/branded-publish-hold.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { TargetExecutionState } from '@genfeedai/contracts';
import { withoutConversationClearedViolations } from '@genfeedai/contracts/api-types/contracts/brand-publish-policy.contract';
import type {
  IBrandPolicyViolation,
  IReleasePolicyHold,
} from '@genfeedai/contracts/interfaces';
import {
  isRecord,
  readNonBlankStringOrNull as readString,
} from '@genfeedai/utils/data/extract.util';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Targets that already went out are never published again. */
const SENT_STATES = [
  TargetExecutionState.PUBLISHING,
  TargetExecutionState.PUBLISHED,
];

export const POLICY_PREVIEW_ACTIONS = [
  'publish-now',
  'reopen',
  'resume',
] as const;

const MAX_RELEASE_TARGETS = 100;

export type ReleasePolicyAction = (typeof POLICY_PREVIEW_ACTIONS)[number];

type PreviewHold = Pick<
  BrandedPublishHoldService,
  'previewViolationsForPost' | 'previewViolationsForText'
>;

function readRecords(value: unknown): Record<string, unknown>[] {
  return (Array.isArray(value) ? value : []).filter(isRecord);
}

function readDate(value: unknown): Date | null {
  const text = readString(value);
  const date = text ? new Date(text) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

/** Flags each violation by whether the person's yes in the conversation clears it. */
function toHolds(
  violations: readonly IBrandPolicyViolation[],
  platform: string,
  index?: number,
): IReleasePolicyHold[] {
  const stays = new Set(withoutConversationClearedViolations(violations));
  return violations.map((violation) => ({
    detail: violation.detail,
    ...(index === undefined ? {} : { index }),
    isClearedByConfirmation: !stays.has(violation),
    platform,
    rule: violation.rule,
  }));
}

/**
 * The brand Policy holds a release would meet, stated before the person
 * confirms it over MCP, so the yes that clears a review-type hold is an
 * informed one. A preview only reads: it records nothing on any post and
 * takes no post-cap lock, so a cap another publish is taking right now can
 * still hold the post afterwards.
 */
@Traced()
@Injectable()
export class PostGroupPolicyPreviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hold: PreviewHold,
  ) {}

  /** The holds of releases a call is about to create, by position in the request. */
  async previewReleases(
    organizationId: string,
    releases: readonly unknown[],
    now: Date = new Date(),
  ): Promise<IReleasePolicyHold[]> {
    const records = releases.map((release) =>
      isRecord(release) ? release : {},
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
    const assetIds = [
      ...new Set(
        records.flatMap((release) =>
          readRecords(release.media).flatMap(
            (item) => readString(item.assetId) ?? [],
          ),
        ),
      ),
    ];
    const [credentials, ingredients] = await Promise.all([
      credentialIds.length
        ? this.prisma.credential.findMany({
            select: { brandId: true, id: true },
            where: scopedWhere(organizationId, { id: { in: credentialIds } }),
          })
        : [],
      assetIds.length
        ? this.prisma.ingredient.findMany({
            select: { category: true, id: true },
            where: scopedWhere(organizationId, { id: { in: assetIds } }),
          })
        : [],
    ]);
    const brandByCredential = new Map(
      credentials.map((credential) => [credential.id, credential.brandId]),
    );
    const categoryByAsset = new Map(
      ingredients.map((ingredient) => [ingredient.id, ingredient.category]),
    );
    const holds: IReleasePolicyHold[] = [];
    for (const [index, release] of records.entries()) {
      // A draft with no time publishes nothing, so no rule can hold it.
      const isDraft =
        (release.status === undefined || release.status === 'draft') &&
        !release.scheduledDate;
      const categories = readRecords(release.media).flatMap(
        (item) => categoryByAsset.get(readString(item.assetId) ?? '') ?? [],
      );
      for (const target of readRecords(release.targets)) {
        const credentialId = readString(target.credentialId) ?? '';
        const brandId =
          readString(release.brandId) ?? brandByCredential.get(credentialId);
        const platform = readString(target.platform) ?? '';
        const publishAt =
          readDate(target.scheduledDate) ?? readDate(release.scheduledDate);
        if (!brandId || (isDraft && !publishAt)) continue;
        const violations = await this.hold.previewViolationsForText({
          brandId,
          format: resolveBrandPolicyDraftFormat(null, categories),
          organizationId,
          platform,
          publishAt: publishAt ?? now,
          text:
            readString(target.caption) ?? readString(release.baseContent) ?? '',
        });
        holds.push(...toHolds(violations, platform, index));
      }
    }
    return holds;
  }

  /**
   * The holds an existing release would meet when `action` runs on it.
   * `publish-now` goes out now; `reopen` goes out at `scheduledDate`.
   */
  async previewRelease(
    organizationId: string,
    releaseId: string,
    action: ReleasePolicyAction,
    scheduledDate?: unknown,
    now: Date = new Date(),
  ): Promise<IReleasePolicyHold[]> {
    const posts = await this.prisma.post.findMany({
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, platform: true },
      // A release targets a handful of channels; this is a ceiling, not a page.
      take: MAX_RELEASE_TARGETS,
      where: scopedWhere(organizationId, {
        credentialId: { not: null },
        // A release id, or the id of a post that has no release yet.
        OR: [{ groupId: releaseId }, { id: releaseId }],
        parentId: null,
        platform: { not: null },
        targetExecutionState: { notIn: SENT_STATES },
      }),
    });
    const publishAt =
      action === 'publish-now'
        ? now
        : action === 'reopen'
          ? (readDate(scheduledDate) ?? undefined)
          : undefined;
    const holds: IReleasePolicyHold[] = [];
    for (const post of posts) {
      holds.push(
        ...toHolds(
          await this.hold.previewViolationsForPost(
            organizationId,
            post.id,
            publishAt,
          ),
          post.platform ?? '',
        ),
      );
    }
    return holds;
  }
}
