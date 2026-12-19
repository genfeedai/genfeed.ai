import { giftTheme } from '@data/gift-palette';
import { giftOrder } from '@data/gift-paths';
import { buildPrivateChristmasMetadata } from '@web-components/christmas/christmas-page-data';
import { filmCopy } from '@web-components/christmas/film-copy';
import { FilmOrderPage } from '@web-components/christmas/film-order';
import { notFound } from 'next/navigation';

type Props = {
  params: Promise<{ language: string; occasion: string; token: string }>;
};
async function resolve({ params }: Props) {
  const { language, occasion, token } = await params;
  const order = giftOrder(language, occasion);
  if (!order) notFound();
  return { ...order, token };
}

export const dynamic = 'force-dynamic';
export async function generateMetadata(props: Props) {
  const { locale, slug } = await resolve(props);
  return buildPrivateChristmasMetadata(filmCopy(locale, slug).t('title'));
}
/** A buyer's private order: preview, payment, review and downloads. */
export default async function GiftFilmPage(props: Props) {
  const order = await resolve(props);
  return (
    <main
      className="min-h-screen bg-background text-foreground"
      lang={order.locale}
      style={giftTheme(order.slug)}
    >
      <FilmOrderPage {...order} />
    </main>
  );
}
