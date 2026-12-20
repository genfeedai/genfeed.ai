import { useRoutedOrganization } from '@genfeedai/contexts/user/organization-context/organization-context';
import { ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES, getOrgSwitchHref } from '@genfeedai/contracts/constants';
import type { LayoutProps } from '@genfeedai/props/layout/layout.props';
import CardIcon from '@ui/card/icon/CardIcon';
import { ErrorFallback } from '@ui/error/ErrorFallback';
import { Button } from '@ui/primitives/button';
import { Building2, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import WorkspaceFrameSkeleton from '@/components/shell/workspace-frame-skeleton/WorkspaceFrameSkeleton';
import WorkspacePagePending from '@/components/shell/workspace-frame-skeleton/WorkspacePagePending';

type RoutedOrganizationBoundaryProps = LayoutProps & {
  /** This page for another organization; by default the same path in it. */
  createHref?: (organizationSlug: string) => string;
  /** Shown while the organization is confirmed; by default the app frame. */
  pendingView?: ReactNode;
};

function OrganizationRoutePending({ status }: { status: string }) {
  const translate = useTranslations('pages.organizationRouting.pending');
  const label =
    status === 'switching' ? translate('switching') : translate('loading');

  // The app frame, not a splash: nothing tenant-scoped mounts until the routed
  // organization is confirmed, but the rail, topbar and page block are there.
  return <WorkspaceFrameSkeleton label={label} />;
}

function OrganizationUnavailable({
  createHref,
}: Pick<RoutedOrganizationBoundaryProps, 'createHref'>) {
  const pathname = usePathname() ?? APP_ROUTES.ROOT;
  const { organizations } = useRoutedOrganization();
  const translate = useTranslations('pages.organizationRouting.unavailable');

  return (
    <main className="flex min-h-dvh w-full items-center justify-center bg-background px-4 py-10 sm:px-6">
      <div className="flex w-full max-w-md flex-col items-center text-center">
        <CardIcon
          className="mb-4"
          tone="destructive"
          size="xl"
          shape="full"
          icon={
            <TriangleAlert
              aria-hidden="true"
              className="size-5 text-destructive"
            />
          }
        />
        <h1 className="text-xl font-semibold text-foreground">
          {translate('title')}
        </h1>
        <p className="mt-2 max-w-sm text-sm text-muted-foreground">
          {translate('description')}
        </p>

        {organizations.length > 0 ? (
          <div className="mt-7 w-full">
            <p className="mb-2 text-left text-xs font-medium text-foreground/60">
              {translate('chooseOrganization')}
            </p>
            <ul className="flex flex-col gap-2">
              {organizations.map((organization) => (
                <li key={organization.id}>
                  <Button
                    asChild
                    withWrapper={false}
                    variant={ButtonVariant.SECONDARY}
                    className="group h-auto w-full justify-start gap-3 px-4 py-3 text-left"
                  >
                    <Link
                      aria-label={translate('openWorkspaceAria', {
                        organization: organization.label,
                      })}
                      href={
                        createHref?.(organization.slug) ??
                        getOrgSwitchHref(organization.slug, pathname)
                      }
                    >
                      <CardIcon
                        as="span"
                        className="transition group-hover:text-foreground"
                        tone="subtle"
                        size="md"
                        icon={Building2}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-foreground">
                          {organization.label}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {organization.isActive
                            ? translate('currentWorkspace')
                            : translate('openWorkspace')}
                        </span>
                      </span>
                    </Link>
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <Link
            className="mt-6 text-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            href={APP_ROUTES.ROOT}
          >
            {translate('returnSetup')}
          </Link>
        )}
      </div>
    </main>
  );
}

/**
 * The page itself, inside the shell. Nothing tenant-scoped mounts until the
 * routed organization is confirmed, so while a member switches organization the
 * shell stays up and this block shows its own loading state in the page's place.
 */
export function RoutedOrganizationPageGate({ children }: LayoutProps) {
  const { isRouteConfirmed, status } = useRoutedOrganization();
  const translate = useTranslations('pages.organizationRouting.pending');

  if (isRouteConfirmed) {
    return <>{children}</>;
  }

  return (
    <WorkspacePagePending
      label={
        status === 'switching' ? translate('switching') : translate('loading')
      }
    />
  );
}

export default function RoutedOrganizationBoundary({
  children,
  createHref,
  pendingView,
}: RoutedOrganizationBoundaryProps) {
  const { isRouteConfirmed, pendingOrganizationId, retry, status } =
    useRoutedOrganization();
  const translate = useTranslations('pages.organizationRouting');

  // The same fragment for a confirmed route and for a member's own switch, so
  // the shell is one mounted tree across the switch. The page inside it is
  // held back by `RoutedOrganizationPageGate`.
  if (
    isRouteConfirmed ||
    (status === 'switching' && Boolean(pendingOrganizationId))
  ) {
    return <>{children}</>;
  }

  if (status === 'unauthorized') {
    return <OrganizationUnavailable createHref={createHref} />;
  }

  if (status === 'failed') {
    return (
      <main className="flex min-h-dvh w-full items-center justify-center bg-background px-4 py-10 sm:px-6">
        <ErrorFallback
          title={translate('failure.title')}
          description={translate('failure.description')}
          resetErrorBoundary={retry}
          data-testid="error-boundary-fallback"
        />
      </main>
    );
  }

  return pendingView ?? <OrganizationRoutePending status={status} />;
}
