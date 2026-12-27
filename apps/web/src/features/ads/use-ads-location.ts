import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { buildAdsManagerQuery } from '@/features/ads/ads-manager.helpers';
import type { AdsManagerLocation } from '@/features/ads/props/ads-manager.props';

/** What an ads page shows, kept in the URL. */
export function useAdsLocation() {
  const pathname = usePathname() ?? '';
  const router = useRouter();
  const currentQuery = useSearchParams()?.toString() ?? '';
  const location: AdsManagerLocation = Object.fromEntries(
    new URLSearchParams(currentQuery),
  );

  function toHref(query: string): string {
    return query ? `${pathname}?${query}` : pathname;
  }

  function hrefWith(key: keyof AdsManagerLocation, value?: string): string {
    return toHref(buildAdsManagerQuery(currentQuery, key, value));
  }

  function choose(key: keyof AdsManagerLocation, value?: string): void {
    router.replace(hrefWith(key, value), { scroll: false });
  }

  function clear(keys: (keyof AdsManagerLocation)[]): void {
    const query = keys.reduce(
      (current, key) => buildAdsManagerQuery(current, key, undefined),
      currentQuery,
    );
    router.replace(toHref(query), { scroll: false });
  }

  return { choose, clear, hrefWith, location };
}
