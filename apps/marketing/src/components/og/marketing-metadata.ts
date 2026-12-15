import {
  getMarketingOgImage,
  MARKETING_OG_SIZE,
} from '@data/marketing-og.data';
import { metadata } from '@helpers/media/metadata/metadata.helper';
import { createPageMetadataWithCanonical as createCanonicalMetadata } from '@helpers/media/metadata/page-metadata.helper';
import type { Metadata } from 'next';

export function withMarketingOgMetadata(
  value: Metadata,
  path: string,
  title: string,
): Metadata {
  const image = getMarketingOgImage(path, title);
  return {
    ...value,
    openGraph: { ...value.openGraph, images: [image] },
    twitter: { ...value.twitter, images: [image] },
  };
}

export function createPageMetadataWithCanonical(
  ...options: Parameters<typeof createCanonicalMetadata>
) {
  const generate = createCanonicalMetadata(...options);
  return async (...args: Parameters<typeof generate>): Promise<Metadata> =>
    withMarketingOgMetadata(await generate(...args), options[2], options[0]);
}

const publicAsset =
  /^(?:https:\/\/cdn\.genfeed\.ai)?\/assets\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.(?:png|jpe?g)$/;

/** Only public gift routes opt in. Keep search metadata and replace both social objects in full. */
export function createGiftPageMetadataWithCanonical(
  title: string,
  description: string,
  publicPath: string,
  ogImage?: string,
) {
  const generate = createCanonicalMetadata(title, description, publicPath);
  const asset =
    ogImage && publicAsset.test(ogImage)
      ? new URL(ogImage, metadata.url)
      : null;
  const image = {
    ...MARKETING_OG_SIZE,
    alt: title,
    type:
      asset && !asset.pathname.endsWith('.png') ? 'image/jpeg' : 'image/png',
    url: asset?.href ?? `${metadata.url}/og/gifts${publicPath}`,
  };
  const social = { title, description, images: [image] };
  return async (...args: Parameters<typeof generate>): Promise<Metadata> => {
    const value = await generate(...args);
    return {
      ...value,
      openGraph: { ...social, type: 'website', url: value.openGraph?.url },
      twitter: { ...social, card: 'summary_large_image' },
    };
  };
}
