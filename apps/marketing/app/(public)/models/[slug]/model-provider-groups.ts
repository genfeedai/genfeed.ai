import type { PublicModelProviderOffer } from '@genfeedai/contracts/interfaces';

export interface ProviderGroup {
  offers: PublicModelProviderOffer[];
  provider: string;
}

/**
 * A provider can serve one model through several endpoints (for example a
 * text-to-video and an image-to-video endpoint). Group the offers so each
 * provider is listed once, keeping the order the providers first appear in.
 */
export function groupOffersByProvider(
  offers: readonly PublicModelProviderOffer[],
): ProviderGroup[] {
  const groups = new Map<string, ProviderGroup>();
  for (const offer of offers) {
    const group = groups.get(offer.provider);
    if (group) {
      group.offers.push(offer);
    } else {
      groups.set(offer.provider, { offers: [offer], provider: offer.provider });
    }
  }
  return [...groups.values()];
}
