'use client';
import type { GiftPage } from '@data/gift-pages';
import type { GiftOrder } from '@data/gift-paths';
import dynamic from 'next/dynamic';
import { GiftShell } from './gift-shell';

// The questionnaire starts from the answers saved on this device, which only
// the browser has, so the server renders the page around it.
const FilmQuestionnaire = dynamic(
  () => import('@web-components/christmas/film-questionnaire'),
  {
    loading: () => <div className="min-h-screen" />,
    ssr: false,
  },
);

export interface GiftStartProps {
  order: GiftOrder;
  page: GiftPage;
}

/** An event's film questionnaire, in the event's own colours. */
export function GiftStart({ order, page }: GiftStartProps) {
  return (
    <GiftShell isOrder page={page}>
      <FilmQuestionnaire isStandalone={false} {...order} />
    </GiftShell>
  );
}
