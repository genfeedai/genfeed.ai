'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import { Button } from '@ui/primitives/button';
import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';
import type { SidebarViewSwitcherProps } from '@/features/posts/props/sidebar-view-switcher.props';

/**
 * Icon-only view switcher for the context sidebar's header, the same pattern
 * as the topbar panel toggles: 32px ghost buttons on a 36px pitch, the open
 * view pressed. Render it inside `ContextSidebarHeaderSlot`.
 */
export default function SidebarViewSwitcher<TView extends string>({
  activeView,
  ariaLabel,
  children,
  onViewChange,
  testId,
  views,
}: SidebarViewSwitcherProps<TView>): React.JSX.Element {
  return (
    <div
      aria-label={ariaLabel}
      className="flex shrink-0 items-center gap-1"
      data-testid={testId}
      role="toolbar"
    >
      {views.map(({ icon: Icon, id, label }) => {
        const isActive = id === activeView;
        return (
          // ui-guard-allow:selection-button -- icon-only view switcher in the sidebar header, the same borderless pattern as the topbar panel toggles; a SegmentedControl draws the grouped border this replaces
          <Button
            ariaLabel={label}
            aria-pressed={isActive}
            className={cn('size-8', SHELL_CHROME_FOCUS_CLASS)}
            key={id}
            onClick={() => onViewChange(id)}
            size={ButtonSize.ICON}
            tooltip={label}
            variant={isActive ? ButtonVariant.SECONDARY : ButtonVariant.GHOST}
            withWrapper={false}
          >
            <Icon className="size-4" />
          </Button>
        );
      })}
      {children}
    </div>
  );
}
