import type { GiftPage } from '@data/gift-pages';
import { GiftEvent } from './gift-event';
import { GiftHome } from './gift-home';
import { GiftRecipient } from './gift-recipient';
import { GiftShell } from './gift-shell';

export interface GiftDisplayProps {
  /** The time of the visit: dates that have passed leave the page. */
  now: number;
  page: GiftPage;
}

export function GiftDisplay({ now, page }: GiftDisplayProps) {
  return (
    <GiftShell page={page}>
      {page.kind === 'hub' && <GiftHome now={now} page={page} />}
      {page.kind === 'occasion' && <GiftEvent now={now} page={page} />}
      {page.kind === 'recipient' && <GiftRecipient page={page} />}
    </GiftShell>
  );
}
