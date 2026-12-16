import 'server-only';
import { readGiftContent } from './gift-content';
import { giftPages, giftPreview } from './gift-pages';

export const publicGifts = giftPages(readGiftContent(process.cwd()));
export function resolvePublicGift(path: string) {
  const page = publicGifts.get(path);
  return page ? giftPreview(page, publicGifts) : null;
}
