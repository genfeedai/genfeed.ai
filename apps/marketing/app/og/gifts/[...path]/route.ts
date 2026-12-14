import { resolvePublicGift } from '@data/gifts.server';
import { createGiftOgHandler } from '@web-components/og/gift-og';
export const GET = createGiftOgHandler(resolvePublicGift);
