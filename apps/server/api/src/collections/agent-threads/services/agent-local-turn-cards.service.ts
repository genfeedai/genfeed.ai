import type { AgentUiAction } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { RedisService } from '@libs/redis/redis.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** A turn runs for at most 15 minutes; the cards outlive it by a wide margin. */
const LOCAL_TURN_CARDS_TTL_SECONDS = 6 * 60 * 60;
/** More cards than one turn can show are dropped, oldest kept. */
const MAX_LOCAL_TURN_CARDS = 100;

interface MemoryEntry {
  cards: string[];
  expiresAt: number;
}

/**
 * A kept card with the brand its tool ran under, so a reader limited to some
 * brands never sees the card of another one. A tool call that names no brand
 * keeps a card any reader of the thread may see.
 */
interface KeptCard {
  brandId?: string;
  card: AgentUiAction;
}

/**
 * The cards the shared tool executor returned during a turn that runs on the
 * user's own CLI. The model turn happens on the user's machine and is saved
 * after it ends, so the cards wait here, keyed by `(thread, turn)`, until
 * Desktop reads them live and the saved turn picks them up. They are only ever
 * written by the server from an executor result, never taken from a client.
 *
 * Redis holds them where it exists. A single-process deployment (no Redis
 * connection) keeps them in this process, which is the only process there is.
 */
@Traced()
@Injectable()
export class AgentLocalTurnCardsService {
  private readonly memory = new Map<string, MemoryEntry>();

  constructor(
    private readonly redisService: RedisService,
    private readonly loggerService: LoggerService,
  ) {}

  async append(
    threadId: string,
    turnId: string,
    cards: readonly AgentUiAction[],
    brandId?: string,
  ): Promise<void> {
    if (cards.length === 0) {
      return;
    }
    const key = this.keyFor(threadId, turnId);
    const serialized = cards.map((card) =>
      JSON.stringify({ ...(brandId ? { brandId } : {}), card } as KeptCard),
    );
    const client = this.redisService.getPublisher();

    try {
      if (client) {
        // One transaction: a connection that drops between the write and the
        // expiry can never leave a list that does not expire.
        const results = await client
          .multi()
          .rpush(key, ...serialized)
          .ltrim(key, 0, MAX_LOCAL_TURN_CARDS - 1)
          .expire(key, LOCAL_TURN_CARDS_TTL_SECONDS)
          .exec();
        const failed = results?.find(([error]) => error);
        if (!results || failed) {
          throw failed?.[0] ?? new Error('The card write was not committed');
        }
        return;
      }
    } catch (error: unknown) {
      // A turn's text must still be saved when the cards cannot be kept.
      this.loggerService.error(
        'AgentLocalTurnCardsService failed to keep local turn cards',
        error,
      );
      return;
    }

    this.sweepMemory();
    const entry = this.memory.get(key);
    this.memory.set(key, {
      cards: [...(entry?.cards ?? []), ...serialized].slice(
        0,
        MAX_LOCAL_TURN_CARDS,
      ),
      expiresAt: Date.now() + LOCAL_TURN_CARDS_TTL_SECONDS * 1000,
    });
  }

  /**
   * The kept cards, oldest first. `brandIds` is the brands the reader may see:
   * omit it for a reader who reaches every brand.
   */
  async list(
    threadId: string,
    turnId: string,
    brandIds?: readonly string[],
  ): Promise<AgentUiAction[]> {
    const key = this.keyFor(threadId, turnId);
    const client = this.redisService.getPublisher();
    let raw: string[];

    try {
      if (client) {
        raw = await client.lrange(key, 0, -1);
      } else {
        this.sweepMemory();
        raw = this.memory.get(key)?.cards ?? [];
      }
    } catch (error: unknown) {
      this.loggerService.error(
        'AgentLocalTurnCardsService failed to read local turn cards',
        error,
      );
      return [];
    }

    return raw.flatMap((entry): AgentUiAction[] => {
      try {
        const kept: unknown = JSON.parse(entry);
        if (kept === null || typeof kept !== 'object') {
          return [];
        }
        const { brandId, card } = kept as Partial<KeptCard>;
        if (card === null || typeof card !== 'object') {
          return [];
        }
        if (brandId && brandIds && !brandIds.includes(brandId)) {
          return [];
        }
        return [card];
      } catch {
        return [];
      }
    });
  }

  async clear(threadId: string, turnId: string): Promise<void> {
    const key = this.keyFor(threadId, turnId);
    const client = this.redisService.getPublisher();
    try {
      if (client) {
        await client.del(key);
        return;
      }
    } catch (error: unknown) {
      this.loggerService.error(
        'AgentLocalTurnCardsService failed to clear local turn cards',
        error,
      );
      return;
    }
    this.memory.delete(key);
  }

  private keyFor(threadId: string, turnId: string): string {
    return `agent:local-turn-cards:${threadId}:${turnId}`;
  }

  private sweepMemory(): void {
    const now = Date.now();
    for (const [key, entry] of this.memory) {
      if (entry.expiresAt <= now) {
        this.memory.delete(key);
      }
    }
  }
}
