import type { GiftPage } from '@data/gift-pages';
import { GiftEvent } from './gift-event';
import { GiftHome } from './gift-home';
import { GiftShell } from './gift-shell';

export interface GiftDisplayProps {
  /** The time of the visit: dates that have passed leave the page. */
  now: number;
  page: GiftPage;
}

export function GiftDisplay({ now, page }: GiftDisplayProps) {
  return (
    <GiftShell page={page}>
      {page.kind === 'hub' ? (
        <GiftHome now={now} page={page} />
      ) : (
        <GiftEvent now={now} page={page} />
      )}
    </GiftShell>
  );
}
