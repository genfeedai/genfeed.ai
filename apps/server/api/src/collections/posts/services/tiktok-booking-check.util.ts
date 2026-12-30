import type { TikTokBookingAudienceService } from '@api/collections/credentials/services/tiktok-booking-audience.service';
import {
  assertValidChannelTargetSchedule,
  type SchedulableChannelTargetFields,
} from '@api/collections/posts/services/channel-target-schedule-validation.util';
import type { PostCreateInput } from '@api/collections/posts/services/post-create.types';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { CredentialPlatform, parsePlatform } from '@genfeedai/contracts';
import type { ChannelTargetValidationResult } from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import { readRecentTikTokPrivacyOptions } from '@genfeedai/contracts/api-types/contracts/tiktok-publishing.contract';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

type CredentialReader = {
  credential: Pick<Prisma.TransactionClient['credential'], 'findMany'>;
};

type TikTokBookingTarget = {
  brandId?: string | null;
  credentialId?: string | null;
  platform?: string | null;
};

type TikTokBookingOptions = { tiktokPrivacyOptions?: string[] | null };

function isTikTokTarget(target: TikTokBookingTarget): boolean {
  return parsePlatform(target.platform) === CredentialPlatform.TIKTOK;
}

/**
 * What TikTok allows for each account a post is booked on, to spread into the
 * channel validation. Reads the answers `TikTokBookingAudienceService` stored
 * just before the booking, so it is safe inside a write transaction. Null, a
 * warning, when an answer is missing, old, or belongs to another organization
 * or brand; nothing for other channels.
 */
export const readTikTokBookingOptions = traced(
  'readTikTokBookingOptions',
  async <T extends TikTokBookingTarget>(
    client: CredentialReader,
    organizationId: string,
    targets: readonly T[],
  ): Promise<(target: T) => TikTokBookingOptions> => {
    const ids = [
      ...new Set(
        targets
          .filter(isTikTokTarget)
          .map(({ credentialId }) => credentialId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const accounts =
      ids.length === 0
        ? []
        : await client.credential.findMany({
            select: { brandId: true, id: true, warmupSignals: true },
            where: scopedWhere(organizationId, { id: { in: ids } }),
          });
    const accountById = new Map(accounts.map((row) => [row.id, row]));
    return (target) => {
      if (!isTikTokTarget(target)) return {};
      const account = accountById.get(target.credentialId ?? '');
      const isOtherBrand =
        account?.brandId &&
        target.brandId &&
        account.brandId !== target.brandId;
      return {
        tiktokPrivacyOptions:
          account && !isOtherBrand
            ? readRecentTikTokPrivacyOptions(account)
            : null,
      };
    };
  },
);

/**
 * Whether an edit books a post, or changes what an existing booking was checked
 * for. A caption edit does not: it leaves the earlier answer as it is.
 */
export function changesBooking(patch: object): boolean {
  return [
    'credentialId',
    'platform',
    'scheduledDate',
    'targetExecutionState',
    'targetSettings',
  ].some(
    (key) => key in patch && patch[key as keyof typeof patch] !== undefined,
  );
}

/** What the post records about its booking check; nothing for other channels. */
export function tikTokValidationColumns(
  validation: ChannelTargetValidationResult | null,
): { targetValidationIssues?: string[]; targetValidationState?: string } {
  if (validation?.platform !== CredentialPlatform.TIKTOK) return {};
  return {
    targetValidationIssues: [...validation.errors, ...validation.warnings].map(
      (issue) => issue.message,
    ),
    targetValidationState: validation.validationState,
  };
}

/**
 * The check a booking makes on a stored or new post: the channel contract,
 * with TikTok's own answer for the account. Throws like
 * `assertValidChannelTargetSchedule`; returns the columns the post keeps.
 */
export const assertBookableChannelTarget = traced(
  'assertBookableChannelTarget',
  async (
    client: CredentialReader,
    organizationId: string,
    fields: SchedulableChannelTargetFields & { brandId?: string | null },
  ): Promise<ReturnType<typeof tikTokValidationColumns>> => {
    const optionsFor = await readTikTokBookingOptions(client, organizationId, [
      fields,
    ]);
    return tikTokValidationColumns(
      assertValidChannelTargetSchedule({ ...fields, ...optionsFor(fields) }),
    );
  },
);

/**
 * Choke point for #5193: every caller of `PostsService.create()` that schedules
 * a standalone Post — POST /posts, replies, autopilot auto-publish, the workflow
 * Publish node, the legacy repeat scheduler — runs the same channel contract
 * check here instead of each hand-rolling its own platform rules.
 */
export const assertBookablePostCreate = traced(
  'assertBookablePostCreate',
  async (
    client: CredentialReader,
    audience:
      | Pick<TikTokBookingAudienceService, 'refreshForBooking'>
      | undefined,
    dto: PostCreateInput,
    ingredients: unknown,
  ): Promise<ReturnType<typeof tikTokValidationColumns>> => {
    await audience?.refreshForBooking(dto.organizationId, [dto.credentialId]);
    return assertBookableChannelTarget(client, dto.organizationId ?? '', {
      brandId: dto.brandId,
      caption: dto.description,
      category: dto.category,
      credentialId: dto.credentialId,
      ingredients,
      platform: dto.platform,
      publishMode: 'scheduled',
      settings: dto.targetSettings as Record<string, unknown> | undefined,
      visibility: dto.visibility,
    });
  },
);
