import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { DEFAULT_REPLY_BOT_COOLDOWN_MINUTES } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { Injectable } from '@nestjs/common';

export interface RateLimitCheck {
  allowed: boolean;
  reason?: string;
  remainingHourly?: number;
  remainingDaily?: number;
  resetTime?: Date;
}

export interface CooldownReservation {
  allowed: boolean;
  reason?: string;
  /** Names the slot taken, for `releaseCooldown`; absent when none was needed. */
  reservedAt?: string;
}

export interface ReplyBotPerson {
  handle?: string;
  id?: string;
}

/** Marks cooldown slots apart from the comments a bot has processed. */
const COOLDOWN_PROCESSED_BY = 'reply_cooldown';

interface RateLimitCounter {
  hourly: number;
  daily: number;
  lastHourReset: Date;
  lastDayReset: Date;
}

interface ReplyBotConfigData {
  rateLimits?: {
    maxRepliesPerHour?: number;
    maxRepliesPerDay?: number;
    cooldownMinutes?: number;
  };
  schedule?: {
    enabled?: boolean;
    activeDays?: string[];
    activeHoursStart?: string;
    activeHoursEnd?: string;
  };
}

const LEADING_AT_SIGN_PATTERN = /^@/;

/** Monitors write `unknown` when the platform names no author. */
function knownIdentity(value: string | undefined): string | undefined {
  const identity = value
    ?.trim()
    .replace(LEADING_AT_SIGN_PATTERN, '')
    .toLowerCase();
  return identity && identity !== 'unknown' ? identity : undefined;
}

function cooldownSlot(
  botConfigId: string,
  organizationId: string,
  person: ReplyBotPerson,
) {
  const identity = knownIdentity(person.id) ?? knownIdentity(person.handle);
  return identity
    ? {
        organizationId,
        processedBy: COOLDOWN_PROCESSED_BY,
        tweetId: `cooldown:${botConfigId}:${identity}`,
      }
    : undefined;
}

@Traced()
@Injectable()
export class RateLimitService {
  private readonly constructorName: string = String(this.constructor.name);

  // In-memory rate limit counters (keyed by botConfigId)
  // For production, consider using Redis for distributed rate limiting
  private counters: Map<string, RateLimitCounter> = new Map();

  constructor(
    private readonly loggerService: LoggerService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Check if a bot is within its rate limits
   */
  checkRateLimit(
    botConfigId: string,
    organizationId: string,
  ): Promise<RateLimitCheck> {
    return this.evaluate(botConfigId, organizationId, false);
  }

  /**
   * Check the limits and, when there is room, take one slot in the same
   * synchronous step. A read-then-increment pair leaves a gap that two
   * concurrent deliveries can both pass; callers that must not exceed a limit
   * reserve first and hand the slot back with `releaseCapacity` if the action
   * never happened.
   */
  reserveCapacity(
    botConfigId: string,
    organizationId: string,
  ): Promise<RateLimitCheck> {
    return this.evaluate(botConfigId, organizationId, true);
  }

  /** Hand back a slot taken by `reserveCapacity` for an action that did not happen. */
  releaseCapacity(botConfigId: string): void {
    const counter = this.counters.get(botConfigId);
    if (!counter) {
      return;
    }
    counter.hourly = Math.max(0, counter.hourly - 1);
    counter.daily = Math.max(0, counter.daily - 1);
  }

  private async evaluate(
    botConfigId: string,
    organizationId: string,
    reserve: boolean,
  ): Promise<RateLimitCheck> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const record = await this.prisma.replyBotConfig.findFirst({
        where: scopedWhere(organizationId, { id: botConfigId }),
        select: { config: true, isActive: true },
      });

      if (!record) {
        return {
          allowed: false,
          reason: 'Bot configuration not found',
        };
      }

      const botConfig = (record.config ?? {}) as ReplyBotConfigData;

      if (!record.isActive) {
        return {
          allowed: false,
          reason: 'Bot is paused',
        };
      }

      // Get or initialize counter for this bot
      let counter = this.counters.get(botConfigId);

      if (!counter) {
        counter = this.initializeCounter();
        this.counters.set(botConfigId, counter);
      }

      // Reset counters if time periods have elapsed
      this.resetCountersIfNeeded(counter);

      // Check rate limits
      const maxHourly = botConfig.rateLimits?.maxRepliesPerHour || 10;
      const maxDaily = botConfig.rateLimits?.maxRepliesPerDay || 50;

      if (counter.hourly >= maxHourly) {
        const resetTime = new Date(
          counter.lastHourReset.getTime() + 60 * 60 * 1000,
        );
        return {
          allowed: false,
          reason: 'Hourly rate limit exceeded',
          remainingDaily: Math.max(0, maxDaily - counter.daily),
          remainingHourly: 0,
          resetTime,
        };
      }

      if (counter.daily >= maxDaily) {
        const resetTime = new Date(
          counter.lastDayReset.getTime() + 24 * 60 * 60 * 1000,
        );
        return {
          allowed: false,
          reason: 'Daily rate limit exceeded',
          remainingDaily: 0,
          remainingHourly: Math.max(0, maxHourly - counter.hourly),
          resetTime,
        };
      }

      if (reserve) {
        counter.hourly++;
        counter.daily++;
      }

      return {
        allowed: true,
        remainingDaily: maxDaily - counter.daily - (reserve ? 0 : 1),
        remainingHourly: maxHourly - counter.hourly - (reserve ? 0 : 1),
      };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      // Default to not allowed on error to prevent rate limit bypass
      return {
        allowed: false,
        reason: 'Rate limit check failed',
      };
    }
  }

  /**
   * Increment the rate limit counter after a successful action
   */
  incrementCounter(botConfigId: string): void {
    let counter = this.counters.get(botConfigId);

    if (!counter) {
      counter = this.initializeCounter();
      this.counters.set(botConfigId, counter);
    }

    // Reset counters if needed before incrementing
    this.resetCountersIfNeeded(counter);

    counter.hourly++;
    counter.daily++;

    this.loggerService.log(`${this.constructorName} incrementCounter`, {
      botConfigId,
      daily: counter.daily,
      hourly: counter.hourly,
    });
  }

  /**
   * Get current usage stats for a bot
   */
  async getUsageStats(
    botConfigId: string,
    organizationId: string,
  ): Promise<{
    hourlyUsed: number;
    hourlyLimit: number;
    dailyUsed: number;
    dailyLimit: number;
    hourlyResetAt: Date;
    dailyResetAt: Date;
  } | null> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const record = await this.prisma.replyBotConfig.findFirst({
        where: scopedWhere(organizationId, { id: botConfigId }),
        select: { config: true },
      });

      if (!record) {
        return null;
      }

      const botConfig = (record.config ?? {}) as ReplyBotConfigData;

      let counter = this.counters.get(botConfigId);

      if (!counter) {
        counter = this.initializeCounter();
        this.counters.set(botConfigId, counter);
      }

      this.resetCountersIfNeeded(counter);

      const maxHourly = botConfig.rateLimits?.maxRepliesPerHour || 10;
      const maxDaily = botConfig.rateLimits?.maxRepliesPerDay || 50;

      return {
        dailyLimit: maxDaily,
        dailyResetAt: new Date(
          counter.lastDayReset.getTime() + 24 * 60 * 60 * 1000,
        ),
        dailyUsed: counter.daily,
        hourlyLimit: maxHourly,
        hourlyResetAt: new Date(
          counter.lastHourReset.getTime() + 60 * 60 * 1000,
        ),
        hourlyUsed: counter.hourly,
      };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      return null;
    }
  }

  /**
   * Check if current time is within the bot's active schedule
   */
  isWithinSchedule(botConfig: ReplyBotConfigData): boolean {
    if (!botConfig.schedule?.enabled) {
      return true; // No schedule means always active
    }

    const now = new Date();
    const currentDay = now
      .toLocaleDateString('en-US', { weekday: 'long' })
      .toLowerCase();
    const currentHour = now.getHours();
    const currentMinute = now.getMinutes();
    const currentTimeMinutes = currentHour * 60 + currentMinute;

    const activeDays = botConfig.schedule.activeDays || [];
    if (activeDays.length > 0 && !activeDays.includes(currentDay)) {
      return false;
    }

    if (
      botConfig.schedule.activeHoursStart &&
      botConfig.schedule.activeHoursEnd
    ) {
      const [startHour, startMin] = botConfig.schedule.activeHoursStart
        .split(':')
        .map(Number);
      const [endHour, endMin] = botConfig.schedule.activeHoursEnd
        .split(':')
        .map(Number);

      const startTimeMinutes = startHour * 60 + startMin;
      const endTimeMinutes = endHour * 60 + endMin;

      // Handle overnight schedules (e.g., 22:00 to 06:00)
      if (startTimeMinutes > endTimeMinutes) {
        return (
          currentTimeMinutes >= startTimeMinutes ||
          currentTimeMinutes < endTimeMinutes
        );
      } else {
        return (
          currentTimeMinutes >= startTimeMinutes &&
          currentTimeMinutes < endTimeMinutes
        );
      }
    }

    return true;
  }

  /**
   * Take the person's cooldown slot for this bot, before a reply is generated.
   *
   * The slot is one database row per bot and person holding the time of the
   * bot's last reply to them, and it is taken in a single statement: of two
   * comments handled at once, by any two workers, only one gets it. Call
   * `releaseCooldown` when no reply went out. A slot whose run died expires with
   * the cooldown.
   */
  async reserveCooldown(
    botConfigId: string,
    organizationId: string,
    person: ReplyBotPerson,
  ): Promise<CooldownReservation> {
    try {
      const record = await this.prisma.replyBotConfig.findFirst({
        where: scopedWhere(organizationId, { id: botConfigId }),
        select: { config: true },
      });
      if (!record) {
        return { allowed: false, reason: 'Bot configuration not found' };
      }

      const botConfig = (record.config ?? {}) as ReplyBotConfigData;
      const cooldownMinutes =
        botConfig.rateLimits?.cooldownMinutes ??
        DEFAULT_REPLY_BOT_COOLDOWN_MINUTES;
      const slot = cooldownSlot(botConfigId, organizationId, person);
      // Without an id or a handle, two people cannot be told apart.
      if (cooldownMinutes <= 0 || !slot) {
        return { allowed: true };
      }

      const now = new Date();
      const renewed = await this.prisma.processedTweet.updateMany({
        data: { processedAt: now },
        where: {
          organizationId: slot.organizationId,
          processedAt: {
            lte: new Date(now.getTime() - cooldownMinutes * 60 * 1000),
          },
          processedBy: slot.processedBy,
          tweetId: slot.tweetId,
        },
      });
      if (renewed.count === 0) {
        const created = await this.prisma.processedTweet.createMany({
          data: [{ ...slot, processedAt: now, replyBotConfigId: botConfigId }],
          skipDuplicates: true,
        });
        if (created.count === 0) {
          return {
            allowed: false,
            reason: `Cooldown: already replied to this person in the last ${cooldownMinutes} min`,
          };
        }
      }
      return { allowed: true, reservedAt: now.toISOString() };
    } catch (error: unknown) {
      this.loggerService.error(
        `${this.constructorName} reserveCooldown failed`,
        error,
      );
      return { allowed: false, reason: 'Cooldown check failed' };
    }
  }

  /**
   * Free a slot taken by `reserveCooldown` for a reply that never went out.
   * `reservedAt` keeps a slow run from freeing a slot another run has since taken.
   */
  async releaseCooldown(
    botConfigId: string,
    organizationId: string,
    person: ReplyBotPerson,
    reservedAt: string | undefined,
  ): Promise<void> {
    const slot = cooldownSlot(botConfigId, organizationId, person);
    if (!reservedAt || !slot) {
      return;
    }
    try {
      await this.prisma.processedTweet.deleteMany({
        where: {
          organizationId: slot.organizationId,
          processedAt: new Date(reservedAt),
          processedBy: slot.processedBy,
          tweetId: slot.tweetId,
        },
      });
    } catch (error: unknown) {
      // The slot expires with the cooldown, so the outcome of the run stands.
      this.loggerService.error(
        `${this.constructorName} releaseCooldown failed`,
        error,
      );
    }
  }

  /**
   * Initialize a new counter
   */
  private initializeCounter(): RateLimitCounter {
    const now = new Date();
    return {
      daily: 0,
      hourly: 0,
      lastDayReset: now,
      lastHourReset: now,
    };
  }

  /**
   * Reset counters if time periods have elapsed
   */
  private resetCountersIfNeeded(counter: RateLimitCounter): void {
    const now = new Date();

    // Reset hourly counter if an hour has passed
    const hoursSinceReset =
      (now.getTime() - counter.lastHourReset.getTime()) / (60 * 60 * 1000);
    if (hoursSinceReset >= 1) {
      counter.hourly = 0;
      counter.lastHourReset = now;
    }

    // Reset daily counter if a day has passed
    const daysSinceReset =
      (now.getTime() - counter.lastDayReset.getTime()) / (24 * 60 * 60 * 1000);
    if (daysSinceReset >= 1) {
      counter.daily = 0;
      counter.lastDayReset = now;
    }
  }

  /**
   * Clear all counters (useful for testing or admin reset)
   */
  clearAllCounters(): void {
    this.counters.clear();
    this.loggerService.log(`${this.constructorName} clearAllCounters`, {
      message: 'All rate limit counters cleared',
    });
  }

  /**
   * Clear counter for a specific bot
   */
  clearBotCounter(botConfigId: string): void {
    this.counters.delete(botConfigId);
    this.loggerService.log(`${this.constructorName} clearBotCounter`, {
      botConfigId,
    });
  }
}
