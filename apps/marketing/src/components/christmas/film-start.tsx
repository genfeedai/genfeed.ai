'use client';
import type { ButtonSize } from '@genfeedai/contracts';
import type { EventSlug, FilmRecipient } from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers';
import { Button } from '@ui/primitives/button';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { localizedPath } from '@website-src/i18n/locale-pages';
import Link from 'next/link';
import { useSyncExternalStore } from 'react';
import { carryEventAttribution } from './christmas-attribution';
import { filmCopy } from './film-copy';

/**
 * The questionnaire's own page. Not under `/<event>/film/`: that is where
 * the private order links live, which analytics and the ad tags never see.
 */
export function filmStartPath(slug: EventSlug): string {
  return `/${slug}/start`;
}

/** A photos order adds a film from a page under its own private link. */
export function filmUpsellPath(token: string): string {
  return `/christmas/photos/${encodeURIComponent(token)}/film`;
}

const subscribeNever = () => () => {};
const readSearch = () => window.location.search;
const readNoSearch = () => '';

export interface FilmStartProps {
  locale: MarketingLocale;
  slug?: EventSlug;
  /** Left out, the questionnaire asks who the film is for. */
  recipient?: FilmRecipient;
  photoOrderToken?: string;
  className?: string;
  size?: ButtonSize;
}

/**
 * The button that starts the film questionnaire. It leads to the
 * questionnaire's page with the gift it is for and the landing page's ad
 * tags, which the order sends with it.
 */
export function FilmStart({
  locale,
  slug = 'christmas',
  recipient,
  photoOrderToken,
  className,
  size,
}: FilmStartProps) {
  const { t } = filmCopy(locale, slug);
  // The server has no address bar: the tags join the link once it hydrates.
  const search = useSyncExternalStore(subscribeNever, readSearch, readNoSearch);
  let href: string;
  if (photoOrderToken) {
    href = localizedPath(filmUpsellPath(photoOrderToken), locale);
  } else {
    const params = new URLSearchParams(recipient && { recipient });
    for (const [key, value] of carryEventAttribution(search))
      params.set(key, value);
    const query = params.toString();
    href = `${localizedPath(filmStartPath(slug), locale)}${query && `?${query}`}`;
  }
  return (
    <Button
      asChild
      className={cn('h-auto min-h-12 whitespace-normal text-center', className)}
      size={size}
    >
      <Link href={href}>{t(photoOrderToken ? 'upsell' : 'start')}</Link>
    </Button>
  );
}
