'use client';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { getBrandEntityId } from '@contexts/user/brand-context/brand-context.helpers';
import { ButtonSize, ButtonVariant, CardGap } from '@genfeedai/contracts';
import {
  APP_DISPLAY_LABELS,
  APP_ROUTES,
  createBrandAppRoute,
} from '@genfeedai/contracts/constants';
import { useSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import Card from '@ui/card/Card';
import CollectionGrid from '@ui/collection/CollectionGrid';
import CollectionItemActions from '@ui/collection/CollectionItemActions';
import CollectionSection from '@ui/collection/CollectionSection';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { MetaLine } from '@ui/typography/meta-line';
import { ChartLine, Cpu, MessageSquare, Workflow } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import OverviewLayout from '@/components/overview/OverviewLayout';
import type {
  OrganizationAutomationBrand,
  OrganizationAutomationBrandCardProps,
} from '@/features/automation/props/organization-automation-overview-page.props';

/**
 * Deep links offered per brand. Automation data itself is brand-scoped, so the
 * org surface is a read across brands rather than an aggregate of its own.
 */
const AUTOMATION_SURFACES = [
  {
    icon: Workflow,
    id: 'workflows',
    path: APP_ROUTES.AUTOMATION.WORKFLOWS,
  },
  { icon: Cpu, id: 'runs', path: APP_ROUTES.AUTOMATION.RUNS },
  {
    icon: MessageSquare,
    id: 'agents',
    path: APP_ROUTES.AUTOMATION.AGENTS,
  },
  {
    icon: ChartLine,
    id: 'analytics',
    path: APP_ROUTES.ANALYTICS.OVERVIEW,
  },
] as const;

/** Placeholder cards while the brand context resolves. */
const ORGANIZATION_AUTOMATION_SKELETON_KEYS = [
  'brand-skeleton-1',
  'brand-skeleton-2',
  'brand-skeleton-3',
] as const;

/**
 * Org-level Automation home at `/:orgSlug/~/automation`.
 *
 * The app rail routes here whenever no brand is selected, so this is the
 * global view: every brand's automation entry points in one place.
 */
export default function OrganizationAutomationOverviewPage() {
  const translate = useTranslations('pages.automation.organizationOverview');
  const { brands, isReady } = useBrand();
  const { orgSlug } = useOrgUrl();
  const settingsModalHref = useSettingsModalHref();

  const brandCards: OrganizationAutomationBrand[] = useMemo(
    () =>
      brands.flatMap((brand) => {
        const id = getBrandEntityId(brand);
        const slug = brand.slug?.trim();

        if (!id || !slug) {
          return [];
        }

        return [
          {
            href: createBrandAppRoute(
              orgSlug,
              slug,
              APP_ROUTES.AUTOMATION.ROOT,
            ),
            id,
            label: brand.label || slug,
            logoUrl: brand.logoUrl,
            slug,
            surfaces: AUTOMATION_SURFACES.map((surface) => ({
              href: createBrandAppRoute(orgSlug, slug, surface.path),
              icon: surface.icon,
              id: surface.id,
              label: translate(`surfaces.${surface.id}`),
            })),
            totalCredentials: brand.totalCredentials,
          },
        ];
      }),
    [brands, orgSlug, translate],
  );

  return (
    <OverviewLayout label={APP_DISPLAY_LABELS.automation} icon={Workflow}>
      {isReady && brandCards.length === 0 ? (
        <EmptyState
          surface="card"
          actions={
            <Button
              asChild
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
            >
              <Link href={settingsModalHref('organization/brands')}>
                {translate('emptyAction')}
              </Link>
            </Button>
          }
          className="mx-auto max-w-xl"
          description={translate('emptyDescription')}
          icon={Workflow}
          title={translate('emptyTitle')}
        />
      ) : null}

      <CollectionSection
        isLoading={!isReady}
        itemCount={brandCards.length}
        title={translate('brandsTitle')}
      >
        <CollectionGrid data-testid="organization-automation-brands">
          {isReady
            ? brandCards.map((brand) => (
                <OrganizationAutomationBrandCard key={brand.id} brand={brand} />
              ))
            : ORGANIZATION_AUTOMATION_SKELETON_KEYS.map((key) => (
                <SkeletonCard
                  key={key}
                  label={translate('loadingBrand')}
                  showImage={false}
                />
              ))}
        </CollectionGrid>
      </CollectionSection>
    </OverviewLayout>
  );
}

function OrganizationAutomationBrandCard({
  brand,
}: OrganizationAutomationBrandCardProps) {
  const translate = useTranslations('pages.automation.organizationOverview');
  const facts = [
    `@${brand.slug}`,
    brand.totalCredentials > 0
      ? translate('platformCount', { count: brand.totalCredentials })
      : null,
  ].filter((fact): fact is string => Boolean(fact));

  return (
    <Card
      gap={CardGap.LG}
      bodyClassName="flex h-full flex-col justify-between"
      className="h-full"
      data-testid="organization-automation-brand-card"
    >
      <div className="flex min-w-0 items-center gap-3">
        <BrandAvatar
          alt={brand.label}
          name={brand.label}
          size="md"
          src={brand.logoUrl}
        />
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold text-foreground">
            {brand.label}
          </h3>
          <MetaLine as="p" isTruncated items={facts} />
        </div>
      </div>

      <CollectionItemActions
        overflow={brand.surfaces.map((surface) => ({
          href: surface.href,
          icon: <surface.icon className="size-4" />,
          id: surface.id,
          label: surface.label,
        }))}
        overflowLabel={translate('moreActions', { brand: brand.label })}
        primary={
          <Button
            asChild
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
          >
            <Link href={brand.href}>{translate('openAutomation')}</Link>
          </Button>
        }
      />
    </Card>
  );
}
