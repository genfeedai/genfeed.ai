import { createLocalizedPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { getTranslations } from 'next-intl/server';
import type adminTitles from '../../messages/en/pages/adminTitles.json';

/** Browser tab title of an admin route, read from `pages.adminTitles`. */
export function createAdminPageMetadata(key: keyof typeof adminTitles) {
  return createLocalizedPageMetadata(async () => {
    const t = await getTranslations('pages.adminTitles');
    return t(key);
  });
}
