import type { PublicModelProviderOffer } from '@genfeedai/contracts/interfaces';

export interface ProviderGroup<T extends { offer: PublicModelProviderOffer }> {
  provider: string;
  rows: T[];
}

/**
 * A provider can serve one model through several endpoints (for example a
 * text-to-video and an image-to-video endpoint). Group the offers so each
 * provider is listed once, keeping the order the providers first appear in.
 */
export function groupRowsByProvider<
  T extends { offer: PublicModelProviderOffer },
>(rows: readonly T[]): ProviderGroup<T>[] {
  const groups = new Map<string, ProviderGroup<T>>();
  for (const row of rows) {
    const group = groups.get(row.offer.provider);
    if (group) {
      group.rows.push(row);
    } else {
      groups.set(row.offer.provider, {
        provider: row.offer.provider,
        rows: [row],
      });
    }
  }
  return [...groups.values()];
}
