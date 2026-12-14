import { readOrganizationAutomationSettings } from '@api/collections/organization-settings/utils/organization-automation-settings.util';
import {
  BREAKOUT_WINNER_DETECTED_EVENT,
  type BreakoutWinnerDetectedEvent,
} from '@api/collections/outliers/breakout-winner-detected.event';
import { PostRepurposeService } from '@api/collections/posts/services/post-repurpose.service';
import {
  SourcePostLibraryService,
  SourcePostMediaPendingError,
} from '@api/collections/source-posts/services/source-post-library.service';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { CacheService } from '@api/services/cache/cache.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  fromPrismaCredentialPlatform,
  Platform,
  PostRepurposeMode,
} from '@genfeedai/contracts';
import {
  getChannelCapability,
  resolveChannelStatusIssue,
} from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import { isReplyPost } from '@genfeedai/helpers';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';

/** Long enough for a save and a handful of drafts; the lock is extended while it runs. */
const DRAFTS_LOCK_TTL_SECONDS = 120;

/** Far above the accounts one brand connects; it only bounds the read. */
const MAX_BRAND_CREDENTIALS = 200;
const SAVE_FAILURE_NOTE =
  '. Drafts were not created because the post could not be saved. Check the original media and try saving it to your Library.';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A channel the scheduler can take a post for, so a draft there is worth saving. */
function isDraftableChannel(platform: Platform): boolean {
  const capability = getChannelCapability(platform);
  return (
    !!capability && resolveChannelStatusIssue(capability)?.severity !== 'error'
  );
}

/**
 * The organization's opt-in breakout drafts (#13088). When one of the brand's posts takes
 * off, it is saved as a draft for each of the brand's other connected channels, using the
 * deterministic repurpose: no credits, and the drafts are never scheduled or published.
 *
 * Collections repeat, so this is idempotent: a channel that already holds the post, as a
 * repurpose of it or as a target of its group, gets nothing, even when the member deleted
 * that draft. A native post is first saved to the Library; a video still being copied
 * drafts on a later collection. A failure is logged and never reaches the collection.
 */
@Traced()
@Injectable()
export class BreakoutRepurposeDraftsListener {
  private readonly context = { service: BreakoutRepurposeDraftsListener.name };

  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly library: SourcePostLibraryService,
    private readonly repurposer: PostRepurposeService,
    private readonly logger: LoggerService,
    private readonly activities: ActivityRecorderService,
  ) {}

  @OnEvent(BREAKOUT_WINNER_DETECTED_EVENT)
  async handleWinnerDetected(
    event: BreakoutWinnerDetectedEvent,
  ): Promise<void> {
    try {
      // The API and the workers both collect; one of them drafts a given breakout at a time.
      await this.cache.withLock(
        `breakout-repurpose-drafts:${event.organizationId}:${event.sourcePostId ?? event.postId}`,
        () => this.draft(event),
        DRAFTS_LOCK_TTL_SECONDS,
      );
    } catch (error: unknown) {
      this.logger.warn('Breakout drafts were not saved', {
        ...this.context,
        error: errorMessage(error),
        organizationId: event.organizationId,
        responseId: event.responseId,
      });
    }
  }

  /** Returns the ids of the drafts it saved. */
  async draft(event: BreakoutWinnerDetectedEvent): Promise<string[]> {
    const settings = await readOrganizationAutomationSettings(
      this.prisma,
      event.organizationId,
    );
    if (!settings.isBreakoutRepurposeDraftsEnabled) return [];

    const postId = await this.resolvePostId(event);
    if (!postId) return [];
    const source = await this.prisma.post.findFirst({
      select: { groupId: true, id: true, parentId: true, targetSettings: true },
      where: scopedWhere(event.organizationId, {
        brandId: event.brandId,
        id: postId,
        isDeleted: false,
      }),
    });
    if (!source || isReplyPost(source)) return [];

    return (
      (await this.cache.withLock(
        `breakout-repurpose-group:${event.organizationId}:${event.brandId}:${source.groupId ?? source.id}`,
        () => this.draftTargets(event, source),
        DRAFTS_LOCK_TTL_SECONDS,
      )) ?? []
    );
  }

  private async draftTargets(
    event: BreakoutWinnerDetectedEvent,
    source: { groupId: string | null; id: string },
  ): Promise<string[]> {
    const drafted: string[] = [];
    for (const target of await this.targets(event, source)) {
      try {
        const { draft } = await this.repurposer.repurpose({
          credentialId: target.credentialId,
          mode: PostRepurposeMode.DETERMINISTIC,
          organizationId: event.organizationId,
          platform: target.platform,
          postId: source.id,
          userId: event.userId,
        });
        drafted.push(draft.id);
      } catch (error: unknown) {
        // One channel refusing the post (a caption or media rule) leaves the others.
        this.logger.warn('Breakout draft was not saved for a channel', {
          ...this.context,
          error: errorMessage(error),
          organizationId: event.organizationId,
          platform: target.platform,
          postId: source.id,
        });
      }
    }
    return drafted;
  }

  private async updateOffer(
    event: BreakoutWinnerDetectedEvent,
    failed: boolean,
  ) {
    const offer = event.offer;
    if (!offer) return;
    if (Boolean(offer.currentValue?.endsWith(SAVE_FAILURE_NOTE)) === failed)
      return;
    try {
      await this.activities.update(
        { id: offer.id, organizationId: event.organizationId },
        { value: failed ? offer.value + SAVE_FAILURE_NOTE : offer.value },
      );
    } catch (error: unknown) {
      this.logger.warn('Could not update the breakout offer', {
        ...this.context,
        error: errorMessage(error),
        responseId: event.responseId,
      });
    }
  }

  private async resolvePostId(
    event: BreakoutWinnerDetectedEvent,
  ): Promise<string | null> {
    if (event.postId) return event.postId;
    // TikTok gives no video file to save, so a native TikTok post cannot travel.
    if (!event.sourcePostId || event.platform === Platform.TIKTOK) return null;
    let saved: string | null;
    try {
      saved = await this.library.resolveBreakoutPost(event.sourcePostId, {
        brandId: event.brandId,
        organizationId: event.organizationId,
        userId: event.userId,
      });
    } catch (error: unknown) {
      if (!(error instanceof SourcePostMediaPendingError)) {
        this.logger.warn('Breakout drafts were not created', {
          ...this.context,
          organizationId: event.organizationId,
          sourcePostId: event.sourcePostId,
          error: errorMessage(error),
        });
        await this.updateOffer(event, true);
        return null;
      }
      this.logger.log('Breakout drafts wait for the post to be saved', {
        ...this.context,
        error: errorMessage(error),
        organizationId: event.organizationId,
        sourcePostId: event.sourcePostId,
      });
      return null;
    }
    if (saved) await this.updateOffer(event, false);
    return saved;
  }

  /**
   * The brand's other connected channels, one account per channel (the oldest), minus
   * every channel that already holds this post.
   */
  private async targets(
    event: BreakoutWinnerDetectedEvent,
    source: { groupId: string | null; id: string },
  ): Promise<{ credentialId: string; platform: Platform }[]> {
    const credentials = await this.prisma.credential.findMany({
      orderBy: { createdAt: 'asc' },
      select: { id: true, platform: true },
      take: MAX_BRAND_CREDENTIALS,
      where: scopedWhere(event.organizationId, {
        brandId: event.brandId,
        isConnected: true,
        isDeleted: false,
      }),
    });
    const byPlatform = new Map<Platform, string>();
    for (const credential of credentials) {
      const platform = fromPrismaCredentialPlatform(credential.platform);
      if (
        !platform ||
        platform === event.platform ||
        byPlatform.has(platform) ||
        !isDraftableChannel(platform)
      )
        continue;
      byPlatform.set(platform, credential.id);
    }
    if (byPlatform.size === 0) return [];

    // One row per channel answers the question, so the read never grows with the posts.
    const held = await this.prisma.post.findMany({
      distinct: ['platform'],
      select: { platform: true },
      take: byPlatform.size,
      where: scopedWhere(event.organizationId, {
        brandId: event.brandId,
        // `undefined` opts out of the live-only default: a draft the member threw
        // away is not saved again.
        isDeleted: undefined,
        OR: [
          { originalPostId: source.id },
          ...(source.groupId ? [{ groupId: source.groupId }] : []),
        ],
        platform: { in: [...byPlatform.keys()] },
      }),
    });
    for (const row of held) byPlatform.delete(row.platform as Platform);
    return [...byPlatform].map(([platform, credentialId]) => ({
      credentialId,
      platform,
    }));
  }
}
