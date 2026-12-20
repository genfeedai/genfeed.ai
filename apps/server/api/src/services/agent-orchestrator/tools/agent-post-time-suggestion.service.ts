import {
  CredentialPostingTimesService,
  type CredentialSchedulingContext,
} from '@api/collections/credentials/services/credential-posting-times.service';
import { SchedulesService } from '@api/collections/schedules/services/schedules.service';
import { findNextFreeSlot } from '@genfeedai/contracts/api-types/contracts/credential-posting-times.contract';
import type {
  AgentPublishTimeSuggestion,
  PostingTimeRecommendation,
} from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Leaves room to read and edit the post before its time arrives. */
const REVIEW_LEAD_MS = 30 * 60 * 1_000;

type SuggestionChannel = { credentialId: string; platform: string };

type ChannelSchedule = SuggestionChannel & {
  schedule: CredentialSchedulingContext;
  timezone: string;
};

/**
 * Picks one time for a post that goes to several channels and says what the
 * time is based on. A saved posting time comes first, then what the account's
 * own results show, then a common time for the platform. Costs no credits.
 */
@Traced()
@Injectable()
export class AgentPostTimeSuggestionService {
  constructor(
    private readonly postingTimesService: CredentialPostingTimesService,
    private readonly schedulesService: SchedulesService,
  ) {}

  async suggest(input: {
    brandId?: string;
    channels: SuggestionChannel[];
    organizationId: string;
    timezone?: string;
  }): Promise<AgentPublishTimeSuggestion | undefined> {
    const after = new Date(Date.now() + REVIEW_LEAD_MS);
    const channels = await Promise.all(
      input.channels.map(async (channel): Promise<ChannelSchedule> => {
        const schedule = await this.postingTimesService.getSchedulingContext(
          input.organizationId,
          channel.credentialId,
          after,
        );
        return {
          ...channel,
          schedule,
          timezone: schedule.timezone ?? input.timezone ?? 'UTC',
        };
      }),
    );

    for (const channel of channels) {
      const slot = findNextFreeSlot({
        after,
        occupiedInstants: channel.schedule.occupiedInstants,
        preferredTimes: channel.schedule.preferredTimes,
        timezone: channel.timezone,
      });
      if (slot.found) {
        return {
          basis: 'account_times',
          platform: channel.platform,
          scheduledAt: slot.instant,
          timezone: slot.timezone,
        };
      }
    }

    const recommended = await Promise.all(
      channels.map(async (channel) => ({
        channel,
        recommendation: await this.schedulesService.getOptimalTime(
          {
            brandId: input.brandId,
            credentialId: channel.credentialId,
            platform: channel.platform,
            timezone: channel.timezone,
          },
          input.organizationId,
        ),
      })),
    );
    const best =
      recommended.find((entry) => entry.recommendation.basis === 'learned') ??
      recommended[0];
    return best
      ? this.fromRecommendation(best.channel, best.recommendation, after)
      : undefined;
  }

  private fromRecommendation(
    channel: ChannelSchedule,
    recommendation: PostingTimeRecommendation,
    after: Date,
  ): AgentPublishTimeSuggestion | undefined {
    const isLearned = recommendation.basis === 'learned';
    // Learned windows are ranked, so only the first is the one that did best.
    const windows = isLearned
      ? recommendation.windows.slice(0, 1)
      : recommendation.windows;
    const slot = findNextFreeSlot({
      after,
      occupiedInstants: channel.schedule.occupiedInstants,
      preferredTimes: windows.map((window) => ({
        hour: window.startHour,
        minute: 0,
      })),
      timezone: channel.timezone,
      weekday: windows[0]?.weekday ?? undefined,
    });
    if (!slot.found) return undefined;

    return {
      basis: recommendation.basis,
      platform: channel.platform,
      ...(isLearned ? { postCount: recommendation.eligibleCount } : {}),
      scheduledAt: slot.instant,
      timezone: slot.timezone,
    };
  }
}
