import { giftOrder, giftPath } from '@data/gift-paths';
import { publicGifts } from '@data/gifts.server';
import { buildPrivateChristmasMetadata } from '@web-components/christmas/christmas-page-data';
import { filmCopy } from '@web-components/christmas/film-copy';
import { GiftStart } from '@web-components/gifts/gift-start';
import { notFound } from 'next/navigation';

type Props = { params: Promise<{ language: string; occasion: string }> };
async function resolve({ params }: Props) {
  const { language, occasion } = await params;
  const order = giftOrder(language, occasion);
  const page = order && publicGifts.get(giftPath(order.locale, order.slug));
  if (!page) notFound();
  return { order, page };
}

export const dynamic = 'force-dynamic';
export async function generateMetadata(props: Props) {
  const { order } = await resolve(props);
  return buildPrivateChristmasMetadata(
    filmCopy(order.locale, order.slug).t('title'),
  );
}
/** The film questionnaire of an event that takes orders. */
export default async function GiftStartPage(props: Props) {
  const { order, page } = await resolve(props);
  return <GiftStart order={order} page={page} />;
}
