import type {
  NativeSecondaryAppId,
  OrganizationModuleId,
} from '@genfeedai/contracts/constants';
import { cdnAsset } from '@helpers/media/cdn/cdn.helper';
import type {
  AppCatalogCategoryId,
  AppCatalogPresentation,
} from '@/props/apps/organization-apps-page.props';

/** Categories in display order. */
export const APP_CATALOG_CATEGORY_IDS = [
  'create',
  'publish',
  'automate',
] as const satisfies readonly AppCatalogCategoryId[];

/**
 * Presentation per organization module, shared by Apps and the Modules
 * settings page: category and the designed thumbnail. Set
 * `thumbnailSrc` on an entry to swap its tile for real artwork; nothing else
 * changes. Core apps (Publishing, Analytics, Ads, Discovery, Messages) are
 * never listed as installable entries in Apps.
 */
export const APP_CATALOG: Record<
  OrganizationModuleId | NativeSecondaryAppId,
  AppCatalogPresentation
> = {
  ads: { art: 'stats', category: 'publish', tone: 'info' },
  newsletter: { art: 'inbox', category: 'publish', tone: 'primary' },
  analytics: {
    art: 'stats',
    category: 'publish',
    tone: 'primary',
  },
  automation: {
    thumbnailSrc: cdnAsset('/assets/app-catalog/automation.webp'),
    art: 'flow',
    category: 'automate',
    tone: 'info',
  },
  clipper: {
    thumbnailSrc: cdnAsset('/assets/app-catalog/clipper.webp'),
    art: 'trim',
    category: 'create',
    tone: 'warning',
  },
  discovery: {
    thumbnailSrc: cdnAsset('/assets/app-catalog/discovery.webp'),
    art: 'trend',
    category: 'publish',
    tone: 'success',
  },
  editor: {
    thumbnailSrc: cdnAsset('/assets/app-catalog/editor.webp'),
    art: 'timeline',
    category: 'create',
    tone: 'info',
  },
  messages: {
    thumbnailSrc: cdnAsset('/assets/app-catalog/messages.webp'),
    art: 'inbox',
    category: 'publish',
    tone: 'primary',
  },
  motion: {
    thumbnailSrc: cdnAsset('/assets/app-catalog/motion.webp'),
    art: 'motion',
    category: 'create',
    tone: 'warning',
  },
  publishing: {
    art: 'schedule',
    category: 'publish',
    tone: 'warning',
  },
  playground: {
    thumbnailSrc: cdnAsset('/assets/app-catalog/playground.webp'),
    art: 'prompt',
    category: 'create',
    tone: 'primary',
  },
  storyboard: {
    thumbnailSrc: cdnAsset('/assets/app-catalog/storyboard.webp'),
    art: 'frames',
    category: 'create',
    tone: 'success',
  },
  turbo: {
    thumbnailSrc: cdnAsset('/assets/app-catalog/turbo.webp'),
    art: 'layers',
    category: 'create',
    tone: 'info',
  },
};
