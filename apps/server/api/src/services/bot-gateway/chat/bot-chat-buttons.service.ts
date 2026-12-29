import { randomBytes } from 'node:crypto';
import type {
  BotChatButton,
  BotChatPendingCard,
} from '@api/services/bot-gateway/chat/bot-chat.types';
import { CacheService } from '@api/services/cache/cache.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const CARD_TTL_SECONDS = 7 * 24 * 60 * 60;
const PRESS_PATTERN = /^([\w-]{12}):(\d{1,2})$/;

/**
 * Keeps what the buttons under a message do. The chat only carries a random
 * token, because a button holds 64 bytes and its content must not be trusted.
 */
@Traced()
@Injectable()
export class BotChatButtonsService {
  constructor(private readonly cacheService: CacheService) {}

  /** The buttons to send, or none when they could not be kept. */
  async save(card: BotChatPendingCard): Promise<BotChatButton[]> {
    if (card.actions.length === 0) return [];
    const token = randomBytes(9).toString('base64url');
    if (!(await this.store(token, card))) return [];
    return card.actions.map((action, index) => ({
      data: `${token}:${index}`,
      label: action.label,
    }));
  }

  read(data: string): { index: number; token: string } | null {
    const [, token, index] = PRESS_PATTERN.exec(data) ?? [];
    return token && index ? { index: Number(index), token } : null;
  }

  /** Reads the card and leaves it, so a press that is not the owner's keeps it. */
  peek(token: string): Promise<BotChatPendingCard | null> {
    return this.cacheService.get<BotChatPendingCard>(this.key(token));
  }

  /** Hands the card out once, so two quick presses cannot act twice. */
  take(token: string): Promise<BotChatPendingCard | null> {
    return this.cacheService.getdel<BotChatPendingCard>(this.key(token));
  }

  /** Put a taken card back, so the person can press again. */
  async restore(token: string, card: BotChatPendingCard): Promise<void> {
    await this.store(token, card);
  }

  private store(token: string, card: BotChatPendingCard): Promise<boolean> {
    return this.cacheService.set(this.key(token), card, {
      ttl: CARD_TTL_SECONDS,
    });
  }

  private key(token: string): string {
    return `bot-chat:card:${token}`;
  }
}
