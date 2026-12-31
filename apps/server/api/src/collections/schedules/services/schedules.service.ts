import {
  assertPlatformAvailable,
  withoutHiddenYoutube,
} from '@api/action-origin/youtube-app-only.policy';
import { derivedPerformanceWhere } from '@api/analytics/derived-metrics.policy';
import { TikTokBookingAudienceService } from '@api/collections/credentials/services/tiktok-booking-audience.service';
import { readTikTokBookingOptions } from '@api/collections/posts/services/tiktok-booking-check.util';
import { GetOptimalTimeDto } from '@api/collections/schedules/dto/optimal-time.dto';
import {
  buildPostingTimeRecommendation,
  toPostingWindowPosts,
} from '@api/collections/schedules/utils/posting-time-recommendation.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ValidationException } from '@api/exceptions/validation.exception';
import { HandleErrors } from '@api/helpers/decorators/error-handler.decorator';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type {
  ChannelCapability,
  ChannelCapabilityListOptions,
  ChannelTargetValidationResult,
  ValidateChannelTargetSettingsInput,
} from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import {
  listChannelCapabilities as resolveChannelCapabilities,
  getChannelCapability as resolveChannelCapability,
  validateChannelTargetSettings as resolveChannelTargetValidation,
  validateChannelTargetSettingsInputSchema,
} from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import type { PostingTimeRecommendation } from '@genfeedai/contracts/interfaces';
import { computePostingWindows } from '@genfeedai/helpers';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const DAY_MS = 24 * 60 * 60 * 1000;

@Traced()
@Injectable()
export class SchedulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tiktokAudience: TikTokBookingAudienceService,
  ) {}

  listChannelCapabilities(
    options: ChannelCapabilityListOptions = {},
  ): ChannelCapability[] {
    return withoutHiddenYoutube(
      resolveChannelCapabilities(options),
      (capability) => capability.platform,
    );
  }

  getChannelCapability(platform: string): ChannelCapability {
    const capability = resolveChannelCapability(platform);

    if (!capability) {
      throw new NotFoundException('Channel capability', platform);
    }
    assertPlatformAvailable(capability.platform);

    return capability;
  }

  /**
   * What booking would answer. The TikTok levels always come from the caller's
   * own connected account, never from the request.
   */
  async validateChannelTargetSettings(
    input: ValidateChannelTargetSettingsInput,
    organizationId: string,
  ): Promise<ChannelTargetValidationResult> {
    assertPlatformAvailable(resolveChannelCapability(input.platform)?.platform);
    const parsed = validateChannelTargetSettingsInputSchema.safeParse(input);
    if (!parsed.success) return resolveChannelTargetValidation(input);
    const { tiktokPrivacyOptions: _untrusted, ...target } = parsed.data;
    if (target.publishMode !== 'draft')
      await this.tiktokAudience.refreshForBooking(organizationId, [
        target.credentialId,
      ]);
    const optionsFor = await readTikTokBookingOptions(
      this.prisma,
      organizationId,
      [target],
    );
    return resolveChannelTargetValidation({ ...target, ...optionsFor(target) });
  }

  /**
   * Best posting time for one platform, learned from the organization's own
   * measured posts (median engagement rate per local slot) or, when there is
   * not enough data, the platform default times labelled as defaults. No model
   * is asked, so no numbers are invented and no credits are spent.
   */
  @HandleErrors('get optimal posting time', 'schedules')
  async getOptimalTime(
    dto: GetOptimalTimeDto,
    organizationId: string,
  ): Promise<PostingTimeRecommendation> {
    const platform = dto.platform.toLowerCase();
    assertPlatformAvailable(platform);
    const timezone = dto.timezone || 'UTC';
    const nowMs = Date.now();
    const since = new Date(
      nowMs - SchedulesService.POSTING_LOOKBACK_DAYS * DAY_MS,
    );

    const posts = await this.prisma.post.findMany({
      orderBy: { publishedAt: 'desc' },
      select: { id: true, publishedAt: true },
      take: SchedulesService.POSTING_SAMPLE_LIMIT,
      where: scopedWhere(organizationId, {
        platform,
        publishedAt: { gte: since, lte: new Date(nowMs) },
        ...(dto.brandId ? { brandId: dto.brandId } : {}),
        ...(dto.credentialId ? { credentialId: dto.credentialId } : {}),
      }),
    });

    const measurements =
      posts.length === 0
        ? []
        : await this.prisma.contentPerformance.findMany({
            select: { engagementRate: true, measuredAt: true, postId: true },
            where: scopedWhere(organizationId, {
              engagementRate: { not: null },
              ...derivedPerformanceWhere(),
              measuredAt: { not: null },
              postId: { in: posts.map((post) => post.id) },
            }),
          });

    try {
      return buildPostingTimeRecommendation(
        platform,
        computePostingWindows({
          nowMs,
          posts: toPostingWindowPosts(posts, measurements),
          timezone,
        }),
      );
    } catch (error) {
      if (error instanceof RangeError) {
        throw new ValidationException(error.message);
      }
      throw error;
    }
  }

  private static readonly POSTING_LOOKBACK_DAYS = 90;
  private static readonly POSTING_SAMPLE_LIMIT = 500;
}
