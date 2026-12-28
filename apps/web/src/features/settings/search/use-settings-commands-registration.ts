'use client';

import { isBetterAuthEnabled } from '@genfeedai/auth-client';
import {
  hasOrganizationBillingHint,
  shouldShowCreditsNav,
} from '@genfeedai/config/license';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { getBrandOrganizationSlug } from '@genfeedai/contexts/user/brand-context/brand-context.helpers';
import { useRoutedOrganization } from '@genfeedai/contexts/user/organization-context/organization-context';
import { SettingsSurface } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  parseScopedAppPath,
  SETTINGS_MODAL_PARAM,
} from '@genfeedai/contracts/constants';
import type { AppContext } from '@genfeedai/contracts/interfaces';
import type { ICommand } from '@genfeedai/contracts/interfaces/ui/command-palette.interface';
import { buildSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import { CommandPaletteService } from '@genfeedai/services/core/command-palette.service';
import { getDesktopCreditsVisibility } from '@genfeedai/services/core/desktop-runtime.service';
import { Settings } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import {
  buildSettingsSearchCatalog,
  resolveSettingsSearchHref,
} from '@/config/settings-search-catalog';
import {
  type SettingsPageAccessState,
  useSettingsPageAccess,
} from '@/features/settings/access/use-settings-page-access';
import { useOnboardingRouteAccess } from '@/hooks/navigation/use-onboarding-route-access/use-onboarding-route-access';
import { useCommandPalette } from '@/hooks/ui/use-command-palette/use-command-palette';
import { useDesktopRuntimeContext } from '@/hooks/ui/use-desktop-runtime-context/use-desktop-runtime-context';
import { useIsDesktopClient } from '@/hooks/ui/use-is-desktop-client/use-is-desktop-client';
import type { SettingsSearchItem } from '@/props/ui/settings-search/settings-search.props';
import { useSettingsNavigation } from './use-settings-navigation';

interface BuildScopeCommandsOptions {
  brandSlug: string;
  isEnterprise: boolean;
  showCredits: boolean;
  navigate: (href: string) => void;
  orgSlug: string;
  pageAccess: SettingsPageAccessState['pages'];
  /** Boosted priority for a result matching the operator's current module. */
  priority: number;
}

/**
 * `href` opens the Settings window over the agent conversation. When the page
 * on screen has that organization and brand, or the settings are the person's
 * own, it opens there instead.
 */
function openOverCurrentPage(href: string): string {
  const target = new URL(href, window.location.origin);
  const pageId = target.searchParams.get(SETTINGS_MODAL_PARAM);
  const current = parseScopedAppPath(window.location.pathname);
  const wanted = parseScopedAppPath(target.pathname);
  const isSameOrganization =
    !wanted.orgSlug || wanted.orgSlug === current.orgSlug;
  const isSameBrand =
    !wanted.brandSlug || wanted.brandSlug === current.brandSlug;
  if (!pageId || !isSameOrganization || !isSameBrand) {
    return href;
  }

  return `${buildSettingsModalHref(
    window.location.pathname,
    window.location.search,
    pageId,
  )}${target.hash}`;
}

function toCommand(
  item: SettingsSearchItem,
  href: string,
  options: BuildScopeCommandsOptions,
): ICommand {
  const extraKeywords =
    item.id === 'organization/agents'
      ? ['automation', 'workflows', 'scheduled']
      : [];
  return {
    action: () => options.navigate(openOverCurrentPage(href)),
    category: 'settings',
    description: item.description,
    icon: Settings,
    id: `settings-catalog:${item.id}`,
    keywords:
      extraKeywords.length > 0
        ? [...new Set([...item.keywords, ...extraKeywords])]
        : item.keywords,
    label: item.label,
    priority: options.priority,
  };
}

function buildCommandsForScope(
  scope: SettingsSurface,
  options: BuildScopeCommandsOptions,
): ICommand[] {
  return buildSettingsSearchCatalog({
    isEnterprise: options.isEnterprise,
    scope,
    showCredits: options.showCredits,
  }).flatMap((item) => {
    if (options.pageAccess[item.id] === 'refused') {
      return [];
    }
    const href = resolveSettingsSearchHref(item, {
      brandSlug: options.brandSlug,
      orgSlug: options.orgSlug,
    });

    return href ? [toCommand(item, href, options)] : [];
  });
}

/**
 * `currentApp` has no distinct value for Settings — it falls back to
 * 'workspace' there, same as the bare Workspace dashboard. Boosting on that
 * value ranks settings destinations first when the operator isn't deep in a
 * specialized creative module (Studio/Library/Publishing/Automation/
 * Analytics/Discovery/Messages/Agent), where a module-specific command
 * matching the same query should usually win instead (#4660 review: rank by
 * the current module, not by which settings sub-scope a result belongs to).
 */
function resolvePriority(currentApp: AppContext | undefined): number {
  return currentApp === 'workspace' || currentApp === undefined ? 7 : 5;
}

/**
 * Registers the real settings destinations (personal, organization, brand)
 * as command-palette commands, sourced from the same catalog the old
 * settings-only `Search settings…` dropdown used — so the shared ⌘K palette
 * can reach every settings page, including Personal/Organization
 * Settings/Brand Management/Billing (`commands.registry.ts` no longer
 * registers those separately — see its `createDefaultCommands` doc comment).
 *
 * Commands register when the settings destination is accessible. Personal
 * items need no organization; organization items use confirmed or known
 * active context, and brand items require a matching organization.
 */
export function useSettingsCommandsRegistration(currentApp?: AppContext): void {
  const runtime = useDesktopRuntimeContext();
  const isSubscriptionAvailable =
    runtime.status === 'web' || runtime.status === 'ready';
  const showCredits = shouldShowCreditsNav(
    getDesktopCreditsVisibility(runtime),
  );
  const navigate = useSettingsNavigation();
  const pathname = usePathname();
  const { canRender, redirectTarget } = useOnboardingRouteAccess(
    APP_ROUTES.SETTINGS.PERSONAL,
  );
  const isDesktop = useIsDesktopClient();
  const isAccessible = isDesktop || (canRender && !redirectTarget);
  const { selectedBrand } = useBrand();
  const { confirmedOrganizationSlug, isRouteConfirmed, organizations, status } =
    useRoutedOrganization();
  const routeOrgSlug = parseScopedAppPath(pathname)?.orgSlug;
  const isKeylessScopedRoute =
    Boolean(routeOrgSlug) &&
    !isBetterAuthEnabled() &&
    isRouteConfirmed &&
    status === 'unscoped';
  const isContextReady = routeOrgSlug
    ? isKeylessScopedRoute ||
      (status === 'matched' &&
        isRouteConfirmed &&
        confirmedOrganizationSlug === routeOrgSlug)
    : status === 'matched' || status === 'unscoped';
  const brandOrgSlug = getBrandOrganizationSlug(selectedBrand);
  const activeOrganizationSlug = !routeOrgSlug
    ? organizations.find((organization) => organization.isActive)?.slug
    : '';
  const orgSlug = isContextReady
    ? (isKeylessScopedRoute ? routeOrgSlug : confirmedOrganizationSlug) ||
      activeOrganizationSlug ||
      brandOrgSlug
    : '';
  const brandSlug =
    orgSlug && brandOrgSlug === orgSlug ? (selectedBrand?.slug ?? '') : '';
  const isEnterprise = hasOrganizationBillingHint();
  const priority = resolvePriority(currentApp);
  const { state: palette } = useCommandPalette();
  const { pages: pageAccess } = useSettingsPageAccess(palette.isOpen);

  // use-effect-audit: ignore registers the commands with the command palette
  useEffect(() => {
    if (!isAccessible) return;

    const options: BuildScopeCommandsOptions = {
      brandSlug,
      isEnterprise,
      navigate,
      orgSlug,
      pageAccess,
      priority,
      showCredits,
    };

    const commands: ICommand[] = [
      ...buildCommandsForScope(SettingsSurface.PERSONAL, options),
      ...(orgSlug
        ? buildCommandsForScope(SettingsSurface.ORGANIZATION, options)
        : []),
      ...(orgSlug && brandSlug
        ? [
            ...buildCommandsForScope(SettingsSurface.BRAND, options),
            {
              action: () =>
                options.navigate(
                  `/${orgSlug}/${brandSlug}${APP_ROUTES.AUTOMATION.RUNS}?view=schedules`,
                ),
              category: 'settings' as const,
              description: 'Automation · Runs',
              icon: Settings,
              id: `settings-catalog:brand:${APP_ROUTES.AUTOMATION.RUNS}?view=schedules`,
              keywords: ['agent', 'automation', 'jobs', 'scheduled', 'brand'],
              label: 'Scheduled Jobs',
              priority: options.priority,
            },
          ]
        : []),
    ].filter(
      (command) =>
        isSubscriptionAvailable ||
        command.id !== 'settings-catalog:organization/subscription',
    );

    const registeredIds =
      commands.length > 0
        ? CommandPaletteService.registerCommands(commands)
        : [];

    return () => {
      if (registeredIds.length > 0) {
        CommandPaletteService.unregisterCommands(registeredIds);
      }
    };
  }, [
    brandSlug,
    isAccessible,
    isEnterprise,
    isSubscriptionAvailable,
    navigate,
    orgSlug,
    pageAccess,
    priority,
    showCredits,
  ]);
}
