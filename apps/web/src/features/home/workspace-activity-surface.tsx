'use client';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { ButtonSize, ButtonVariant, PageScope } from '@genfeedai/contracts';
import { createBrandAppRoute } from '@genfeedai/contracts/constants';
import type { IActivity } from '@genfeedai/contracts/interfaces';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { ListRow } from '@ui/lists/list-row/ListRow';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import DateText from '@ui/time/DateText';
import { MetaLine } from '@ui/typography/meta-line';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';
import {
  getActivityDescription,
  getActivityDestinationPath,
  getActivityDetailText,
  getActivityLifecycleText,
} from '@/features/activities/activities-list.utils';
import ActivityThumbnailCell from '@/features/activities/components/ActivityThumbnailCell';
import { useActivities } from '@/hooks/data/activities/use-activities/use-activities';
import { useActivityMessageFormatter } from '@/hooks/i18n/useActivityMessageFormatter';
import {
  getActivityBadge,
  summarizeWorkspaceActivity,
} from './workspace-activity.helpers';
import {
  EmptyLine,
  ErrorLine,
  SurfaceTitleLink,
} from './workspace-surface-parts';

const ACTIVITY_ROW_LIMIT = 5;
const ACTIVITY_MODULES = [
  'all',
  'library',
  'publishing',
  'automation',
  'discovery',
] as const;
export default function WorkspaceActivitySurface({
  activityHref,
  orgSlug,
  brandSlug,
}: {
  activityHref: string;
  orgSlug: string;
  brandSlug?: string;
}) {
  const translate = useTranslations('common');
  const activityMessageFormatter = useActivityMessageFormatter();
  // Brand pages (`/:org/:brand/…`) read only that brand's activity; the
  // org-level home (`/:org/~/…`) has no brand and reads the organization feed.
  const { brandId } = useCollectionScope();
  const { filteredActivities, isError, isLoading, refresh } = useActivities({
    limit: 50,
    scope: brandId ? PageScope.BRAND : PageScope.ORGANIZATION,
  });
  const [module, setModule] = useState('all');
  const recentActivities = summarizeWorkspaceActivity(filteredActivities)
    .filter(
      (activity) =>
        module === 'all' ||
        getActivityDestinationPath(activity)?.startsWith(`/${module}`),
    )
    .slice(0, ACTIVITY_ROW_LIMIT);
  const { brands } = useBrand();

  return (
    <WorkspaceSurface
      data-testid="operational-home-activity"
      isLoading={isLoading}
      loadingRows={{ count: ACTIVITY_ROW_LIMIT, size: 'media' }}
      density="compact"
      flush
      title={
        <SurfaceTitleLink href={activityHref}>
          {translate('home.activity.title')}
        </SurfaceTitleLink>
      }
      actions={
        <>
          <FilterMenu
            align="end"
            facets={[
              {
                defaultValue: 'all',
                key: 'module',
                label: translate('home.activity.modulesLabel'),
                onChange: setModule,
                options: ACTIVITY_MODULES.map((value) => ({
                  label: translate(`home.activity.modules.${value}`),
                  value,
                })),
                selection: 'single',
                value: module,
              },
            ]}
            onClear={() => setModule('all')}
          />
          <Button asChild size={ButtonSize.SM} variant={ButtonVariant.GHOST}>
            <Link href={activityHref}>
              {translate('home.activity.fullHistory')}
            </Link>
          </Button>
        </>
      }
    >
      {isError ? (
        <ErrorLine
          description={translate('home.activity.unavailable')}
          onRetry={refresh}
        />
      ) : recentActivities.length === 0 ? (
        <EmptyLine description={translate('home.activity.empty')} />
      ) : (
        <div>
          {recentActivities.map((activity: IActivity) => {
            const badge = getActivityBadge(activity);
            const assetPath = getActivityDestinationPath(activity);
            const activityBrandSlug =
              brandSlug ||
              brands.find((brand) => brand.id === activity.brandId)?.slug;
            const assetHref =
              assetPath && activityBrandSlug
                ? createBrandAppRoute(orgSlug, activityBrandSlug, assetPath)
                : undefined;
            const detail = [
              !brandSlug ? activity.brandLabel : undefined,
              getActivityLifecycleText(activity),
              getActivityDetailText(activity, (reason) =>
                translate(
                  `notificationInbox.generationFailureReasons.${reason}`,
                ),
              ),
            ].filter(Boolean);
            return (
              <ListRow
                data-testid="operational-home-activity-row"
                density="compact"
                key={activity.id}
                leading={
                  assetHref ? (
                    <Link
                      href={assetHref}
                      aria-label={translate('home.activity.openObject', {
                        title: getActivityDescription(
                          activity,
                          activityMessageFormatter,
                        ),
                      })}
                    >
                      <ActivityThumbnailCell activity={activity} />
                    </Link>
                  ) : undefined
                }
                description={
                  detail.length ? (
                    <MetaLine isInline items={detail} />
                  ) : undefined
                }
                meta={
                  <DateText
                    emptyLabel={translate('home.timeUnavailable')}
                    value={activity.createdAt}
                  />
                }
                title={
                  assetHref ? (
                    <Link href={assetHref}>
                      {getActivityDescription(
                        activity,
                        activityMessageFormatter,
                      )}
                    </Link>
                  ) : (
                    getActivityDescription(activity, activityMessageFormatter)
                  )
                }
                trailing={<Badge status={badge.status} />}
              />
            );
          })}
        </div>
      )}
    </WorkspaceSurface>
  );
}
