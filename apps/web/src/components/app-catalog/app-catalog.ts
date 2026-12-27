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
 * Presentation per organization module, shared by both Apps tabs: category and
 * cover art. Core apps (Publishing, Analytics, Discovery, Messages) are never
 * listed as installable entries in Apps.
 */
export const APP_CATALOG: Record<
  OrganizationModuleId | NativeSecondaryAppId,
  AppCatalogPresentation
> = {
  ads: {
    category: 'publish',
    thumbnailSrc: cdnAsset('/assets/app-catalog/ads.webp'),
  },
  newsletter: {
    category: 'publish',
    thumbnailSrc: cdnAsset('/assets/app-catalog/newsletter.webp'),
  },
  analytics: {
    category: 'publish',
    thumbnailSrc: cdnAsset('/assets/app-catalog/analytics.webp'),
  },
  automation: {
    category: 'automate',
    thumbnailSrc: cdnAsset('/assets/app-catalog/automation.webp'),
  },
  clipper: {
    category: 'create',
    thumbnailSrc: cdnAsset('/assets/app-catalog/clipper.webp'),
  },
  discovery: {
    category: 'publish',
    thumbnailSrc: cdnAsset('/assets/app-catalog/discovery.webp'),
  },
  editor: {
    category: 'create',
    thumbnailSrc: cdnAsset('/assets/app-catalog/editor.webp'),
  },
  messages: {
    category: 'publish',
    thumbnailSrc: cdnAsset('/assets/app-catalog/messages.webp'),
  },
  motion: {
    category: 'create',
    thumbnailSrc: cdnAsset('/assets/app-catalog/motion.webp'),
  },
  publishing: {
    category: 'publish',
    thumbnailSrc: cdnAsset('/assets/app-catalog/publishing.webp'),
  },
  playground: {
    category: 'create',
    thumbnailSrc: cdnAsset('/assets/app-catalog/playground.webp'),
  },
  storyboard: {
    category: 'create',
    thumbnailSrc: cdnAsset('/assets/app-catalog/storyboard.webp'),
  },
  turbo: {
    category: 'create',
    thumbnailSrc: cdnAsset('/assets/app-catalog/turbo.webp'),
  },
};
