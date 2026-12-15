import { GIFT_LANGUAGES, giftPath } from '@data/gift-paths';
import { publicGifts } from '@data/gifts.server';
import { GiftDisplay } from '@web-components/gifts/gift-display';
import { createGiftPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';
import type { Metadata, ResolvingMetadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';

type Props = {
  params: Promise<{ language: string; occasion: string; path?: string[] }>;
};
async function resolve({ params }: Props) {
  const { language, occasion, path = [] } = await params;
  const locale = GIFT_LANGUAGES.find((key) => key === language);
  if (
    !locale ||
    path.length > 1 ||
    occasion.includes('/') ||
    path[0]?.includes('/')
  )
    notFound();
  const page = publicGifts.get(giftPath(locale, occasion, path[0]));
  if (!page) notFound();
  return page;
}
export async function generateMetadata(
  props: Props,
  parent: ResolvingMetadata,
): Promise<Metadata> {
  const { title, subtitle, path, languages, locale, ogImage } =
    await resolve(props);
  const base = await createGiftPageMetadataWithCanonical(
    title,
    subtitle,
    path,
    ogImage,
  )({}, parent);
  return {
    ...base,
    alternates: { ...base.alternates, languages },
    openGraph: { ...base.openGraph, locale },
    referrer: 'no-referrer',
  };
}
export default async function Page(props: Props) {
  // Order and dates follow the day of the visit, never the day of the build.
  await connection();
  return <GiftDisplay now={Date.now()} page={await resolve(props)} />;
}
