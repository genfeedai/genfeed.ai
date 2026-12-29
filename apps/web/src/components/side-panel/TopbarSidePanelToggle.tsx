'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import { Button } from '@ui/primitives/button';
import {
  SHELL_CHROME_FOCUS_CLASS,
  TOPBAR_ICON_BUTTON_CLASS,
} from '@ui-constants/shell-chrome.constant';
import {
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useNotificationInbox } from '@/components/shell/use-notification-inbox';
import { useSidePanel } from './side-panel.context';

const BUTTON_CLASS = cn(TOPBAR_ICON_BUTTON_CLASS, SHELL_CHROME_FOCUS_CLASS);

function UnreadCount({
  children,
}: {
  readonly children: (unreadCount: number) => ReactNode;
}) {
  return children(useNotificationInbox(false).count.data?.unreadCount ?? 0);
}

/**
 * The side panel's two controls in the window's corner: full width while it is
 * open, and the toggle. Closed, the toggle shows a dot for unread
 * notifications. Admin has no notifications.
 */
export default function TopbarSidePanelToggle({
  isAdminChrome,
}: {
  readonly isAdminChrome: boolean;
}) {
  const translate = useTranslations('common.sidePanel');
  const panel = useSidePanel();
  if (!panel) {
    return null;
  }

  const { canOpen, isFullWidth, isOpen } = panel;
  const ToggleIcon = isOpen ? PanelRightClose : PanelRightOpen;
  const FullWidthIcon = isFullWidth ? Minimize2 : Maximize2;
  const fullWidthLabel = translate(isFullWidth ? 'exitFullWidth' : 'fullWidth');

  const renderToggle = (unreadCount: number) => {
    const label = !canOpen
      ? translate('unavailable')
      : isOpen
        ? translate('close')
        : unreadCount > 0
          ? translate('openUnread', { count: unreadCount })
          : translate('open');

    return (
      <Button
        aria-controls="workspace-context-inspector"
        aria-expanded={isOpen}
        ariaLabel={label}
        className={cn('relative', BUTTON_CLASS)}
        data-testid="topbar-side-panel-toggle"
        isDisabled={!canOpen}
        onClick={panel.toggle}
        ref={panel.toggleRef}
        size={ButtonSize.ICON}
        tooltip={label}
        variant={ButtonVariant.GHOST}
        withWrapper={false}
      >
        <ToggleIcon aria-hidden="true" className="size-4" />
        {!isOpen && unreadCount > 0 ? (
          <span
            aria-hidden="true"
            className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-info"
            data-testid="side-panel-unread-dot"
          />
        ) : null}
      </Button>
    );
  };

  return (
    <>
      {isOpen ? (
        <Button
          ariaLabel={fullWidthLabel}
          aria-pressed={isFullWidth}
          className={cn(BUTTON_CLASS, 'max-md:hidden')}
          data-testid="topbar-side-panel-full-width"
          onClick={panel.toggleFullWidth}
          size={ButtonSize.ICON}
          tooltip={fullWidthLabel}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          <FullWidthIcon aria-hidden="true" className="size-4" />
        </Button>
      ) : null}
      {isAdminChrome ? (
        renderToggle(0)
      ) : (
        <UnreadCount>{renderToggle}</UnreadCount>
      )}
    </>
  );
}
