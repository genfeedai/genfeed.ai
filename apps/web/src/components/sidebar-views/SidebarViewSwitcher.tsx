'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import type { ContextSidebarViews } from '@genfeedai/props/ui/context-sidebar.props';
import { Button } from '@ui/primitives/button';
import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';

/**
 * A selection's views as icon buttons, for places that show a detail outside
 * the side panel (a dialog, a pane over the app). In the side panel the same
 * views are tabs of its top row.
 */
export default function SidebarViewSwitcher({
  activeView,
  label,
  onViewChange,
  testId,
  views,
}: ContextSidebarViews): React.JSX.Element {
  return (
    <div
      aria-label={label}
      className="flex shrink-0 items-center gap-1"
      data-testid={testId}
      role="toolbar"
    >
      {views.map(({ icon: Icon, id, label: viewLabel }) => {
        const isActive = id === activeView;
        return (
          // ui-guard-allow:selection-button -- icon-only view switcher, the same borderless pattern as the topbar panel toggles; a SegmentedControl draws the grouped border this replaces
          <Button
            ariaLabel={viewLabel}
            aria-pressed={isActive}
            className={cn('size-8', SHELL_CHROME_FOCUS_CLASS)}
            key={id}
            onClick={() => onViewChange(id)}
            size={ButtonSize.ICON}
            tooltip={viewLabel}
            variant={isActive ? ButtonVariant.SECONDARY : ButtonVariant.GHOST}
            withWrapper={false}
          >
            <Icon className="size-4" />
          </Button>
        );
      })}
    </div>
  );
}
