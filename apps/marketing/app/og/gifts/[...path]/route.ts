import { resolvePublicGift } from '@data/gifts.server';
import { resolveChristmasCard } from '@web-components/christmas/christmas-card';
import { createGiftOgHandler } from '@web-components/og/gift-og';

export const GET = createGiftOgHandler(
  (path) => resolvePublicGift(path) ?? resolveChristmasCard(path),
);
