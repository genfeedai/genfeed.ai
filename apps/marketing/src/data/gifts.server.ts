import 'server-only';
import { readGiftContent } from './gift-content';
import { giftPages } from './gift-pages';

export const publicGifts = giftPages(readGiftContent(process.cwd()));
export function resolvePublicGift(path: string) {
  const page = publicGifts.get(path);
  if (!page) return null;
  const { title, subtitle, locale } = page;
  return page.parent && !page.links.length
    ? { title: page.parent.title, subtitle: title, locale }
    : { title, subtitle, locale };
}
