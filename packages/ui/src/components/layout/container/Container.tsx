'use client';

import { useSidebarNavigation } from '@genfeedai/contexts/ui/sidebar-navigation-context';
import type { IconComponent } from '@genfeedai/contracts/types/icon';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { ContainerProps } from '@genfeedai/props/ui/ui.props';
import { deferredLogger } from '@genfeedai/services/core/deferred-logger';
import { useOutputPaneHeader } from '@ui/layout/agent-output-layout/output-pane-header.context';
import HeaderTabs from '@ui/layout/container/header-tabs';
import ContainerTitle from '@ui/layout/container-title/ContainerTitle';
import SectionTopbar from '@ui/layout/section-topbar/SectionTopbar';
import { usePageHeaderSlot } from '@ui/primitives/page-header-slot.context';
import type { ReactNode } from 'react';
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

const ContainerInsetContext = createContext(false);

/**
 * Page body shell.
 *
 * **Module-local chrome** (sibling surfaces + primary tools) always renders
 * through {@link SectionTopbar}: full-bleed `border-b`, one fixed right-cluster
 * order — `overflow` (the "..." menu), `refresh`, tabs, `right` (controls then
 * the primary action last). Put Refresh in `refresh`, never inside `right`.
 * One app-wide pattern, not a Discovery-only flourish. Sources:
 * - explicit `headerTabs` (preferred for local nav)
 * - body `tabs` promoted when `right` actions exist
 * - body `tabs` alone (former orphan strip under the title)
 * - breadcrumb / sr-only title + `right` tools (date range, refresh, etc.)
 *
 * **Title-only / create CTA** rows (visible title, no local tab nav) stay in
 * the padded title toolbar — not a second full-bleed bar.
 *
 * Discovery Socials may still render {@link SectionTopbar} as a sibling above a
 * chrome-less Container; both compositions must look identical.
 */
export default function Container({
  label,
  icon,
  titleVisibility = 'visible',
  tabs,
  headerTabs,
  activeTab: controlledActiveTab,
  onTabChange: controlledOnTabChange,
  left,
  leading,
  right,
  refresh,
  overflow,
  isTopbarPinned = false,
  topbarFooter,
  children,
  bodyClassName,
  fullWidth = true,
  className = '',
  moduleChrome,
}: ContainerProps) {
  const isNested = useContext(ContainerInsetContext);
  const [internalActiveTab, setInternalActiveTab] = useState<string>('');
  const hasLeft = Boolean(left);
  const hasLeading = Boolean(leading);
  const { hasCanonicalBreadcrumb } = useSidebarNavigation();
  // A titled page always fills the shell's page header, so its title shows.
  const pageHeader = usePageHeaderSlot();
  const outputPaneHeader = useOutputPaneHeader();
  const hasLabel = Boolean(label);
  const hasPageHeaderTitle = Boolean(pageHeader) && !isNested && hasLabel;
  // A nested section's "..." menu and Refresh join the page header's icon
  // buttons, right after the page's own, instead of a row of their own.
  const nestedIconActionsElement =
    isNested && !outputPaneHeader
      ? (pageHeader?.iconActionsElement ?? null)
      : null;

  const activeTab = controlledActiveTab ?? internalActiveTab;
  const onTabChange = controlledOnTabChange ?? setInternalActiveTab;

  const hasHeaderRight =
    Boolean(right) || Boolean(refresh) || Boolean(overflow);
  const hasBodyTabs = Boolean(tabs && tabs.length > 0);
  // Prefer explicit headerTabs. Body tabs + primary actions used to render as
  // a right-only bar with an orphan strip underneath — always promote.
  const shouldPromoteBodyTabs = hasBodyTabs && hasHeaderRight && !headerTabs;
  // Body tabs alone also join the module bar (no more floating strip).
  const shouldLiftBodyTabsAlone = hasBodyTabs && !headerTabs && !hasHeaderRight;
  const resolvedHeaderTabs: ContainerProps['headerTabs'] = headerTabs
    ? headerTabs
    : shouldPromoteBodyTabs || shouldLiftBodyTabsAlone
      ? {
          activeTab,
          onTabChange,
          tabs,
        }
      : undefined;
  const hasHeaderTabs = Boolean(resolvedHeaderTabs);

  const isTitleChromeSuppressed =
    titleVisibility === 'sr-only' || Boolean(label && hasCanonicalBreadcrumb);
  const hasVisibleTitle = Boolean(label && !isTitleChromeSuppressed);

  // One pattern: SectionTopbar for any local nav and/or chrome-only tools.
  // `moduleChrome`, when a page declares it, decides this outright instead
  // of the heuristic below — see its doc comment on ContainerProps for why:
  // inferring the mode from whichever of these happen to be truthy on THIS
  // render makes a page's structure flip as loading/error/loaded states
  // populate them differently.
  const usesModuleLocalChrome =
    moduleChrome ??
    (hasPageHeaderTitle ||
      hasHeaderTabs ||
      shouldPromoteBodyTabs ||
      shouldLiftBodyTabsAlone ||
      hasLeading ||
      Boolean(overflow) ||
      (!hasVisibleTitle && hasHeaderRight));

  // Dev-only regression net for the flip class of bug this file exists to
  // prevent: catch a mounted Container whose resolved chrome mode changes
  // between renders (right/tabs/headerTabs/leading populated differently
  // across a loading/error/loaded sequence) even though nobody added
  // `moduleChrome` to lock it. `null` marks "no render observed yet" so the
  // very first render never warns.
  const previousModuleChromeRef = useRef<boolean | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const pinnedBarRef = useRef<HTMLDivElement>(null);
  // use-effect-audit: ignore logs a development-only warning
  useEffect(() => {
    if (process.env.NODE_ENV !== 'development') {
      return;
    }

    const previous = previousModuleChromeRef.current;
    if (previous !== null && previous !== usesModuleLocalChrome) {
      deferredLogger.warn(
        "Container's chrome mode changed between renders (classic ↔ SectionTopbar), which reflows the page. If this page's loading/error/loaded branches populate `right`/`tabs`/`headerTabs`/`leading` differently, pass the same `moduleChrome` value on every branch instead of leaving Container to infer it.",
        { next: usesModuleLocalChrome, previous },
      );
    }
    previousModuleChromeRef.current = usesModuleLocalChrome;
  }, [usesModuleLocalChrome]);

  useLayoutEffect(() => {
    if (!isTopbarPinned) {
      return;
    }

    const bar = pinnedBarRef.current;
    const host = containerRef.current;
    if (!bar || !host) {
      return;
    }

    const publishHeight = () => {
      // With a page header the bar's controls render there and leave it empty.
      // The header's own offset must then reach the content unchanged.
      if (bar.offsetHeight === 0) {
        host.style.removeProperty('--pinned-topbar-height');
        return;
      }
      host.style.setProperty('--pinned-topbar-height', `${bar.offsetHeight}px`);
    };
    publishHeight();
    if (typeof ResizeObserver === 'undefined') {
      return () => {
        host.style.removeProperty('--pinned-topbar-height');
      };
    }
    const observer = new ResizeObserver(publishHeight);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      host.style.removeProperty('--pinned-topbar-height');
    };
  }, [isTopbarPinned]);

  // When SectionTopbar owns the chrome title, skip a second sr-only h1 here.
  const needsStandaloneScreenReaderTitle =
    Boolean(label && isTitleChromeSuppressed) && !usesModuleLocalChrome;

  const insetClassName = fullWidth && !isNested ? 'px-5 sm:px-6' : '';
  const bodyInsetClassName = fullWidth ? insetClassName : '';

  // Visible title + primary actions only (e.g. admin "Invite") — padded row.
  const usesTitleActionToolbar =
    hasVisibleTitle && hasHeaderRight && !usesModuleLocalChrome;

  const sectionTitle =
    typeof label === 'string' && label.length > 0 ? label : 'Page';
  const sectionIcon =
    hasVisibleTitle && typeof icon === 'function'
      ? (icon as IconComponent)
      : undefined;

  const moduleTabsNode = resolvedHeaderTabs ? (
    <div className="flex min-w-0 justify-end">
      <HeaderTabs {...resolvedHeaderTabs} />
    </div>
  ) : null;

  // Classic pages share one inset token on every edge: px-5/py-5, sm:px-6/sm:py-6.
  // Title chrome lives inside that inset; suppressing the title must not shrink
  // the top edge independently of left/right.
  const classicPaddingClassName = fullWidth
    ? 'mx-0 max-w-none py-5 sm:py-6'
    : 'mx-auto max-w-[1280px] px-5 py-5 sm:px-6 sm:py-6';

  const moduleSectionTopbar = (
    <SectionTopbar
      title={sectionTitle}
      icon={sectionIcon}
      titleVisibility={hasVisibleTitle ? 'visible' : 'sr-only'}
      leading={leading}
      actions={
        right ? (
          <div
            data-testid="container-header-actions"
            className="flex min-w-0 flex-wrap items-center justify-end gap-2.5"
          >
            {right}
          </div>
        ) : undefined
      }
      refresh={refresh}
      overflow={overflow}
      tabs={moduleTabsNode ?? undefined}
      forceVisible={moduleChrome === true}
    />
  );

  return (
    <ContainerInsetContext.Provider value={true}>
      <div
        ref={containerRef}
        data-testid="container"
        data-nested={isNested || undefined}
        className={cn(
          'w-full',
          !isNested && !usesModuleLocalChrome && classicPaddingClassName,
          !isNested &&
            usesModuleLocalChrome &&
            (fullWidth ? 'mx-0 max-w-none' : 'mx-auto max-w-[1280px]'),
          className,
        )}
        data-module-chrome={
          usesModuleLocalChrome ? 'section-topbar' : 'classic'
        }
      >
        {needsStandaloneScreenReaderTitle ? (
          <ContainerTitle
            title={label as ReactNode}
            titleVisibility="sr-only"
          />
        ) : null}

        {usesModuleLocalChrome && isNested ? (
          <>
            {nestedIconActionsElement && (overflow || refresh)
              ? createPortal(
                  <>
                    {overflow}
                    {refresh}
                  </>,
                  nestedIconActionsElement,
                )
              : null}
            {hasVisibleTitle ||
            hasLeading ||
            moduleTabsNode ||
            right ||
            (!nestedIconActionsElement && (overflow || refresh)) ? (
              <div className="mb-4 flex flex-wrap items-center justify-end gap-3">
                {hasVisibleTitle ? (
                  <ContainerTitle title={label} icon={icon} />
                ) : (
                  <h1 className="sr-only">{sectionTitle}</h1>
                )}
                {leading}
                {nestedIconActionsElement ? null : overflow}
                {nestedIconActionsElement ? null : refresh}
                {moduleTabsNode}
                {right}
              </div>
            ) : hasLabel ? (
              <h1 className="sr-only">{label}</h1>
            ) : null}
          </>
        ) : usesModuleLocalChrome ? (
          isTopbarPinned ? (
            <div
              ref={pinnedBarRef}
              className="sticky top-0 z-30 bg-background"
              data-testid="pinned-section-topbar"
            >
              {moduleSectionTopbar}
              {topbarFooter}
            </div>
          ) : (
            moduleSectionTopbar
          )
        ) : null}

        {usesTitleActionToolbar ? (
          <div
            className={cn(
              'mb-4 flex items-center justify-between gap-4 pb-3',
              insetClassName,
            )}
          >
            <ContainerTitle title={label} icon={icon} />
            <div
              data-testid="container-header-actions"
              className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2.5"
            >
              {overflow}
              {refresh}
              {right}
            </div>
          </div>
        ) : null}

        {hasVisibleTitle &&
        !usesModuleLocalChrome &&
        !usesTitleActionToolbar ? (
          <div className={cn('mb-4 pb-3', insetClassName)}>
            <ContainerTitle title={label} icon={icon} />
          </div>
        ) : null}

        {hasLeft ? (
          <div
            className={cn(
              'mb-4',
              usesModuleLocalChrome && !isNested
                ? cn(bodyInsetClassName, 'pt-5 sm:pt-6')
                : insetClassName,
            )}
          >
            {left}
          </div>
        ) : null}

        <div
          className={cn(
            usesModuleLocalChrome && !isNested
              ? cn(bodyInsetClassName, 'py-5 sm:py-6', bodyClassName)
              : cn(bodyInsetClassName, bodyClassName),
          )}
        >
          {children}
        </div>
      </div>
    </ContainerInsetContext.Provider>
  );
}
