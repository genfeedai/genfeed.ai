import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { getBrandEntityId } from '@genfeedai/contexts/user/brand-context/brand-context.helpers';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createBrandAppRoute,
} from '@genfeedai/contracts/constants';
import { useSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { TrendingUp } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { type ReactNode, useEffect, useMemo } from 'react';
import { BrandPickerCard } from '@/features/brands/components/picker/BrandPickerCard';

function getDiscoveryScopedPath(pathname: string, orgSlug: string): string {
  const marker = `/${orgSlug}/~/discovery`;
  const index = pathname.indexOf(marker);

  if (index === -1) {
    return APP_ROUTES.DISCOVERY.FEED;
  }

  const rest = pathname.slice(index + marker.length);
  return rest
    ? `${APP_ROUTES.DISCOVERY.ROOT}${rest}`
    : APP_ROUTES.DISCOVERY.FEED;
}

/**
 * Discovery data is brand-scoped. On org `~/discovery/*` routes the brand
 * context intentionally clears brandId, so this gate either routes into a
 * brand-scoped discover URL or asks the user to pick a brand.
 */
export function DiscoveryOrgBrandGate({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const { replace } = useRouter();
  const { brands, isReady } = useBrand();
  const { orgSlug } = useOrgUrl();
  const settingsModalHref = useSettingsModalHref();

  const isOrgDiscoveryRoute = Boolean(
    orgSlug && pathname.includes(`/${orgSlug}/~/discovery`),
  );
  const discoveryPath = useMemo(() => {
    const path = getDiscoveryScopedPath(pathname, orgSlug);
    return path === APP_ROUTES.DISCOVERY.TRENDS && query
      ? `${path}?${query}`
      : path;
  }, [orgSlug, pathname, query]);
  const brandChoices = useMemo(
    () =>
      brands
        .map((brand) => ({
          brand,
          href: createBrandAppRoute(orgSlug, brand.slug, discoveryPath),
          id: getBrandEntityId(brand),
        }))
        .filter((choice) => Boolean(choice.id && choice.brand.slug)),
    [brands, orgSlug, discoveryPath],
  );

  // use-effect-audit: ignore redirects the route in the router
  useEffect(() => {
    if (!isOrgDiscoveryRoute || !isReady || brandChoices.length !== 1) {
      return;
    }

    const onlyBrand = brandChoices[0];
    if (!onlyBrand) {
      return;
    }

    replace(onlyBrand.href);
  }, [brandChoices, isOrgDiscoveryRoute, isReady, replace]);

  if (!isOrgDiscoveryRoute) {
    return children;
  }

  if (!isReady) {
    return null;
  }

  if (brandChoices.length === 1) {
    return null;
  }

  if (brandChoices.length === 0) {
    return (
      <EmptyState
        surface="card"
        actions={
          <Button
            asChild
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
          >
            <Link href={settingsModalHref('organization/brands')}>
              Open Brands
            </Link>
          </Button>
        }
        className="mx-auto max-w-xl"
        description="Create or connect a brand first, then open Discovery to explore trends and ads for that brand."
        icon={TrendingUp}
        title="Discovery needs a brand"
      />
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-6 py-10">
      <div className="space-y-2 text-center sm:text-left">
        <h1 className="text-xl font-semibold text-foreground text-balance">
          Choose a brand for Discovery
        </h1>
        <p className="text-sm text-foreground/60">
          Discovery is brand-scoped. Pick which brand&apos;s trends and ads to
          open.
        </p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {brandChoices.map((choice) => (
          <li key={choice.id}>
            <BrandPickerCard
              brand={choice.brand}
              data-testid="discovery-brand-card"
              href={choice.href}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
