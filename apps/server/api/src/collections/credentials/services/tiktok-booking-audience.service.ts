import type { PostDocument } from '@api/collections/posts/post.schema';
import type { PostUpdateInput } from '@api/collections/posts/services/posts.service';
import { changesBooking } from '@api/collections/posts/services/tiktok-booking-check.util';
import { TiktokAuthorizedSignalsService } from '@api/services/integrations/tiktok/services/tiktok-authorized-signals.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  CredentialPlatform,
  fromPrismaCredentialPlatform,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

/** More accounts than a release has; any beyond it are booked with a warning. */
const MAX_ACCOUNTS_PER_BOOKING = 100;
const BOOKED_POST_SELECT = {
  credentialId: true,
  organizationId: true,
  targetExecutionState: true,
} as const;
/** A booking waits this long for TikTok, then goes on with a warning. */
const TIKTOK_BOOKING_WAIT_MS = 10_000;

/**
 * Asks TikTok what each account allows before a post is booked on it. It runs
 * before the write transaction opens, so no transaction waits for TikTok. The
 * answer is stored on the credential, the same place the post form reads, and
 * is reused for five minutes. `readTikTokBookingOptions` reads it back.
 */
@Traced()
@Injectable()
export class TikTokBookingAudienceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly moduleRef: ModuleRef,
  ) {}

  /**
   * Never throws: when TikTok cannot answer, the booking check finds no recent
   * answer and says so.
   */
  async refreshForBooking(
    organizationId: string | null | undefined,
    credentialIds: readonly (string | null | undefined)[],
  ): Promise<void> {
    const ids = [
      ...new Set(credentialIds.filter((id): id is string => Boolean(id))),
    ];
    if (!organizationId || ids.length === 0) return;
    const accounts = await this.prisma.credential.findMany({
      select: { id: true, platform: true },
      where: scopedWhere(organizationId, { id: { in: ids } }),
    });
    await Promise.all(
      accounts
        .filter(
          ({ platform }) =>
            fromPrismaCredentialPlatform(platform) ===
            CredentialPlatform.TIKTOK,
        )
        .map(({ id }) => this.refreshOne(organizationId, id)),
    );
  }

  /** The same, for the accounts of posts already stored. */
  async refreshForPosts(
    organizationId: string,
    where:
      | { campaignId: string }
      | { groupId: string }
      | { id: { in: string[] } },
  ): Promise<void> {
    const posts = await this.prisma.post.findMany({
      distinct: ['credentialId'],
      select: { credentialId: true },
      take: MAX_ACCOUNTS_PER_BOOKING,
      where: scopedWhere(organizationId, {
        ...where,
        platform: CredentialPlatform.TIKTOK,
      }),
    });
    await this.refreshForBooking(
      organizationId,
      posts.map(({ credentialId }) => credentialId),
    );
  }

  /**
   * The same, for an edit that books a post or changes what is booked.
   * `readPost` is asked only when the edit could do that.
   */
  async refreshForPatch(
    patch: PostUpdateInput,
    readPost: (
      select: typeof BOOKED_POST_SELECT,
    ) => Promise<Pick<PostDocument, keyof typeof BOOKED_POST_SELECT> | null>,
  ): Promise<void> {
    const requested = patch.targetExecutionState;
    if (
      !changesBooking(patch) ||
      (requested && requested !== TargetExecutionState.SCHEDULED)
    )
      return;
    const post = await readPost(BOOKED_POST_SELECT);
    if (
      !post ||
      (requested ?? post.targetExecutionState) !==
        TargetExecutionState.SCHEDULED
    )
      return;
    await this.refreshForBooking(post.organizationId, [
      patch.credentialId ?? post.credentialId,
    ]);
  }

  private async refreshOne(
    organizationId: string,
    credentialId: string,
  ): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // Resolved lazily: this service sits in a leaf module that TikTok's own
      // module imports.
      const signals = this.moduleRef.get(TiktokAuthorizedSignalsService, {
        strict: false,
      });
      await Promise.race([
        signals.refresh({ credentialId, organizationId }),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error('TikTok did not answer in time')),
            TIKTOK_BOOKING_WAIT_MS,
          );
        }),
      ]);
    } catch (error: unknown) {
      this.logger.warn('TikTok privacy levels not refreshed before booking', {
        credentialId,
        error: getErrorMessage(error),
        organizationId,
      });
    } finally {
      clearTimeout(timer);
    }
  }
}
