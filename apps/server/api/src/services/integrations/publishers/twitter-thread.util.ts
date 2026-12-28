import { resolveEntityId } from '@api/shared/utils/relation-id/relation-id.util';
import type { ThreadChild } from './interfaces/publisher.interface';
export type TwitterClient = {
  v2: {
    tweet: (
      text: string,
      options?: Record<string, unknown>,
    ) => Promise<{ data?: { id?: string } }>;
    singleTweet: (
      id: string,
    ) => Promise<{ data?: { id?: string }; errors?: unknown[] }>;
    uploadMedia: (
      media: Buffer,
      options: { media_type: string },
    ) => Promise<string>;
  };
};

export type TwitterQuoteOptions = {
  quote_tweet_id?: string;
  reply_settings?: string;
};

export function requireThreadChildId(child: ThreadChild): string | undefined {
  return typeof child.id === 'string' && child.id.length > 0
    ? child.id
    : undefined;
}

export function requireIngredientId(
  ingredient: NonNullable<ThreadChild['ingredients']>[number],
): string | undefined {
  if (typeof ingredient === 'string' && ingredient.length > 0) {
    return ingredient;
  }

  if (ingredient && typeof ingredient === 'object') {
    return resolveEntityId(ingredient.id);
  }

  return undefined;
}
