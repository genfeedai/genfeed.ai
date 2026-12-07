'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';
import { ArrowLeft, ArrowRight, Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCommandPalette } from '@/hooks/ui/use-command-palette/use-command-palette';
import { useHistoryNavigation } from '@/hooks/ui/use-history-navigation/use-history-navigation';
import SidebarToggleButton from './SidebarToggleButton';
import { useShellPanelToggle } from './shell-panel-toggle.context';

type TopbarLeadingControlsProps = {
  /** The desktop app has no browser chrome, so it gets back and forward. */
  hasHistoryControls: boolean;
  sidebarToggle: { isCollapsed: boolean; onToggle: () => void } | null;
};

/**
 * The start of the top bar, from `md` up: the menu toggle, back and forward
 * in the desktop app, then Search (⌘K). A page without a menu can register one
 * panel toggle, which takes the menu toggle's place. They never move when the menu
 * closes. On macOS they start after the traffic lights.
 */
export default function TopbarLeadingControls({
  hasHistoryControls,
  sidebarToggle,
}: TopbarLeadingControlsProps) {
  const router = useRouter();
  const { canGoBack, canGoForward } = useHistoryNavigation();
  const { open: openCommandPalette } = useCommandPalette();
  const translateWindow = useTranslations('common.windowChrome');
  const translateSidebar = useTranslations('common.sidebar');
  const searchLabel = translateSidebar('search');
  const iconButtonClass = cn('size-8 shrink-0', SHELL_CHROME_FOCUS_CLASS);
  const panelToggle = useShellPanelToggle();

  return (
    <div
      className="hidden h-full shrink-0 items-center gap-0.5 md:flex"
      data-desktop-drag="true"
      data-testid="topbar-leading-controls"
      // 8px from the window edge, or just past the macOS traffic lights.
      style={{
        paddingLeft: 'max(0.5rem, var(--desktop-traffic-lights-inset))',
      }}
    >
      {sidebarToggle ? (
        <SidebarToggleButton
          isCollapsed={sidebarToggle.isCollapsed}
          onToggle={sidebarToggle.onToggle}
        />
      ) : panelToggle ? (
        <SidebarToggleButton
          isCollapsed={panelToggle.isCollapsed}
          labels={{
            collapse: panelToggle.collapseLabel,
            expand: panelToggle.expandLabel,
          }}
          onToggle={panelToggle.onToggle}
          side="right"
          testId="topbar-panel-toggle"
        />
      ) : null}
      {hasHistoryControls ? (
        <>
          <Button
            ariaLabel={translateWindow('back')}
            className={iconButtonClass}
            data-testid="desktop-titlebar-back"
            isDisabled={!canGoBack}
            onClick={() => router.back()}
            size={ButtonSize.ICON}
            tooltip={translateWindow('back')}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
          </Button>
          <Button
            ariaLabel={translateWindow('forward')}
            className={iconButtonClass}
            data-testid="desktop-titlebar-forward"
            isDisabled={!canGoForward}
            onClick={() => router.forward()}
            size={ButtonSize.ICON}
            tooltip={translateWindow('forward')}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          >
            <ArrowRight aria-hidden="true" className="size-4" />
          </Button>
        </>
      ) : null}
      <Button
        ariaLabel={searchLabel}
        className={iconButtonClass}
        data-testid="topbar-search"
        onClick={openCommandPalette}
        size={ButtonSize.ICON}
        tooltip={`${searchLabel} ⌘K`}
        variant={ButtonVariant.GHOST}
        withWrapper={false}
      >
        <Search aria-hidden="true" className="size-4" />
      </Button>
    </div>
  );
}
