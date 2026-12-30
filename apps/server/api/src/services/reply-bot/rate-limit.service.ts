import { randomUUID } from 'node:crypto';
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

export interface CapacityReservation {
  allowed: boolean;
  reason?: string;
  /** Names the slot taken, for `releaseCapacity`. */
  reservationId?: string;
  /** When to ask again; absent when asking again would not help. */
  retryAt?: Date;
}

export interface CooldownReservation {
  allowed: boolean;
  reason?: string;
  /** When to ask again; absent when asking again would not help. */
  retryAt?: Date;
  /** Names the slot taken, for `releaseCooldown`; absent when none was needed. */
  reservedAt?: string;
}

export interface ReplyBotPerson {
  handle?: string;
  id?: string;
}

/** Marks cooldown slots apart from the comments a bot has processed. */
const COOLDOWN_PROCESSED_BY = 'reply_cooldown';
/** Marks the slots of a reply limit apart from the comments a bot has processed. */
const CAPACITY_PROCESSED_BY = 'reply_capacity';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** How long to wait after a check that failed for a reason of its own. */
const FAILED_CHECK_RETRY_MS = 5 * MINUTE_MS;

const DEFAULT_MAX_REPLIES_PER_HOUR = 10;
const DEFAULT_MAX_REPLIES_PER_DAY = 50;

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

function readReplyLimits(botConfig: ReplyBotConfigData): {
  maxDaily: number;
  maxHourly: number;
} {
  return {
    maxDaily:
      botConfig.rateLimits?.maxRepliesPerDay || DEFAULT_MAX_REPLIES_PER_DAY,
    maxHourly:
      botConfig.rateLimits?.maxRepliesPerHour || DEFAULT_MAX_REPLIES_PER_HOUR,
  };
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
   * Take one slot of the bot's hourly and daily reply limit.
   *
   * Each slot is a database row, counted and added under one lock per bot, so
   * the limit holds across every API and worker process. Hand the slot back with
   * `releaseCapacity` if the action never happened. A slot whose run died frees
   * itself after a day.
   */
  async reserveCapacity(
    botConfigId: string,
    organizationId: string,
  ): Promise<CapacityReservation> {
    try {
      const record = await this.prisma.replyBotConfig.findFirst({
        select: { config: true, isActive: true },
        where: scopedWhere(organizationId, { id: botConfigId }),
      });
      if (!record) {
        return { allowed: false, reason: 'Bot configuration not found' };
      }
      if (!record.isActive) {
        return { allowed: false, reason: 'Bot is paused' };
      }

      const { maxDaily, maxHourly } = readReplyLimits(
        (record.config ?? {}) as ReplyBotConfigData,
      );
      const slots = {
        organizationId,
        processedBy: CAPACITY_PROCESSED_BY,
        replyBotConfigId: botConfigId,
      };

      return await this.prisma.$transaction(async (tx) => {
        const lock = `reply-capacity:${botConfigId}`;
        // sql-risk-audit: ignore raw-sql-review -- Takes one parameterised transaction lock and reads no table.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))::text`;

        const now = new Date();
        await tx.processedTweet.deleteMany({
          where: {
            organizationId: slots.organizationId,
            processedBy: slots.processedBy,
            replyBotConfigId: slots.replyBotConfigId,
            processedAt: { lte: new Date(now.getTime() - DAY_MS) },
          },
        });
        // Newest first: a limit is full when its nth slot is still inside the
        // window, and has room again once that slot leaves it.
        const taken = await tx.processedTweet.findMany({
          orderBy: { processedAt: 'desc' },
          select: { processedAt: true },
          take: Math.max(maxDaily, maxHourly),
          where: slots,
        });
        const freeAt = (limit: number, windowMs: number): number => {
          const slot = taken[limit - 1];
          return slot ? slot.processedAt.getTime() + windowMs : 0;
        };
        const hourFreeAt = freeAt(maxHourly, HOUR_MS);
        const dayFreeAt = freeAt(maxDaily, DAY_MS);
        const retryAt = Math.max(hourFreeAt, dayFreeAt);
        if (retryAt > now.getTime()) {
          return {
            allowed: false,
            reason:
              dayFreeAt > now.getTime()
                ? 'Daily rate limit exceeded'
                : 'Hourly rate limit exceeded',
            retryAt: new Date(retryAt),
          };
        }

        const reservationId = `capacity:${botConfigId}:${randomUUID()}`;
        await tx.processedTweet.create({
          data: { ...slots, processedAt: now, tweetId: reservationId },
        });
        return { allowed: true, reservationId };
      });
    } catch (error: unknown) {
      this.loggerService.error(
        `${this.constructorName} reserveCapacity failed`,
        error,
      );
      return {
        allowed: false,
        reason: 'Rate limit check failed',
        retryAt: new Date(Date.now() + FAILED_CHECK_RETRY_MS),
      };
    }
  }

  /** Hand back a slot taken by `reserveCapacity` for an action that did not happen. */
  async releaseCapacity(
    organizationId: string,
    reservationId: string | undefined,
  ): Promise<void> {
    if (!reservationId) {
      return;
    }
    try {
      await this.prisma.processedTweet.deleteMany({
        where: {
          organizationId: organizationId,
          processedBy: CAPACITY_PROCESSED_BY,
          tweetId: reservationId,
        },
      });
    } catch (error: unknown) {
      // The slot stays taken until it leaves the window: too few replies, not
      // too many.
      this.loggerService.error(
        `${this.constructorName} releaseCapacity failed`,
        error,
      );
    }
  }

  /**
   * Check if a bot is within its rate limits
   */
  async checkRateLimit(
    botConfigId: string,
    organizationId: string,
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
      const { maxDaily, maxHourly } = readReplyLimits(botConfig);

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

      return {
        allowed: true,
        remainingDaily: maxDaily - counter.daily - 1,
        remainingHourly: maxHourly - counter.hourly - 1,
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

      const { maxDaily, maxHourly } = readReplyLimits(botConfig);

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
            lte: new Date(now.getTime() - cooldownMinutes * MINUTE_MS),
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
          const taken = await this.prisma.processedTweet.findFirst({
            select: { processedAt: true },
            where: {
              organizationId: slot.organizationId,
              processedBy: slot.processedBy,
              tweetId: slot.tweetId,
            },
          });
          // A slot handed back in the meantime is free now.
          const retryAt = taken
            ? taken.processedAt.getTime() + cooldownMinutes * MINUTE_MS
            : now.getTime();
          return {
            allowed: false,
            reason: `Cooldown: already replied to this person in the last ${cooldownMinutes} min`,
            retryAt: new Date(Math.max(retryAt, now.getTime() + 1000)),
          };
        }
      }
      return { allowed: true, reservedAt: now.toISOString() };
    } catch (error: unknown) {
      this.loggerService.error(
        `${this.constructorName} reserveCooldown failed`,
        error,
      );
      return {
        allowed: false,
        reason: 'Cooldown check failed',
        retryAt: new Date(Date.now() + FAILED_CHECK_RETRY_MS),
      };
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
