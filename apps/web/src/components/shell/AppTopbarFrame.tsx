'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import { Button } from '@ui/primitives/button';
import { TOPBAR_CONTROL_GAP_CLASS } from '@ui-constants/shell-chrome.constant';
import { Menu, X } from 'lucide-react';
import type { AppTopbarFrameProps } from '@/props/ui/app-topbar-frame.props';

/**
 * The app's one top bar: the page's header row, then the side panel's. Phones
 * get one bar with the menu button and the brand switcher. Every control is
 * h-8. What it shows comes in through props, so it is the same signed out.
 */
export default function AppTopbarFrame({
  breadcrumb,
  breadcrumbSlotRef,
  isBesideMenu = false,
  isBreadcrumbOnPhone = false,
  isMenuOpen,
  isPageCovered = false,
  onMenuToggle,
  panel,
  scope,
  trailing,
}: AppTopbarFrameProps) {
  const ToggleIcon = isMenuOpen ? X : Menu;

  return (
    <header className="h-full w-full">
      <div
        data-testid="app-protected-topbar-inner"
        className={cn(
          'flex h-full w-full items-center gap-1 px-2 md:gap-0',
          panel && 'md:pr-0',
          isPageCovered && 'md:justify-end',
          // Beside the open menu it lines up with the page's own title.
          isBesideMenu ? 'md:pl-6' : 'md:pl-1',
        )}
      >
        <div
          className={cn(
            '@container/topbar-page flex h-full min-w-0 flex-1 items-center gap-1 md:gap-3',
            // The open panel's header starts right after this row. While it is
            // shut the panel toggle just continues the row.
            panel &&
              'md:pr-[min(0.75rem,var(--workspace-inspector-width,0px))]',
            isPageCovered && 'md:hidden',
          )}
          data-testid="app-protected-topbar-page"
        >
          <div
            className={cn(
              'pointer-events-auto flex min-w-0 items-center gap-1 md:gap-1.5',
              isBesideMenu && 'md:hidden',
            )}
          >
            {onMenuToggle ? (
              <Button
                type="button"
                variant={ButtonVariant.GHOST}
                size={ButtonSize.ICON}
                className="size-8 md:hidden"
                data-active={isMenuOpen ? 'true' : 'false'}
                ariaLabel={
                  isMenuOpen ? 'Close navigation menu' : 'Open navigation menu'
                }
                onClick={onMenuToggle}
                withWrapper={false}
              >
                <ToggleIcon className="size-4" />
              </Button>
            ) : null}

            {isBesideMenu ? null : scope}
          </div>

          <div
            className={cn(
              'group/breadcrumb pointer-events-auto min-w-0 flex-1 md:flex md:items-center md:gap-1.5',
              !isBreadcrumbOnPhone && 'hidden',
            )}
            data-testid="app-protected-topbar-breadcrumb"
          >
            {breadcrumb}
            {breadcrumbSlotRef ? (
              <div
                // Shares the row with the breadcrumb: both truncate.
                className="flex min-w-0 grow items-center gap-1.5 empty:hidden max-md:hidden"
                data-breadcrumb-slot=""
                data-testid="app-protected-topbar-breadcrumb-slot"
                ref={breadcrumbSlotRef}
              />
            ) : null}
          </div>

          <div
            className={cn(
              'pointer-events-auto ml-auto flex min-w-0 shrink-0 items-center justify-end',
              TOPBAR_CONTROL_GAP_CLASS,
            )}
            data-testid="app-protected-topbar-trailing"
          >
            {trailing}
          </div>
        </div>

        {panel}
      </div>
    </header>
  );
}
