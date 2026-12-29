'use client';

import {
  ContextSidebarHeaderOutlet,
  ContextSidebarOutlet,
} from '@contexts/ui/context-sidebar-context';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { ContextSidebarContextValue } from '@genfeedai/props/ui/context-sidebar.props';
import { Button } from '@ui/primitives/button';
import { PanelRightClose } from 'lucide-react';
import { useTranslations } from 'next-intl';

type WorkspaceContextSidebarRailProps = {
  readonly contextSidebar: ContextSidebarContextValue;
};

/**
 * The selected record in a pane of its own, for surfaces that open over the app
 * (settings, a workflow, a creative tool) and so cannot use the side panel.
 */
export function WorkspaceContextSidebarRail({
  contextSidebar,
}: WorkspaceContextSidebarRailProps) {
  const translate = useTranslations('common.contextSidebar');
  const { selection } = contextSidebar;
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-selection-kind={selection?.kind}
      data-testid="context-sidebar"
    >
      <div className="flex min-h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2">
        <div className="min-w-0">
          <p
            className="truncate text-sm font-medium text-foreground"
            data-testid="context-sidebar-title"
          >
            {selection?.title ?? translate('empty')}
          </p>
          {selection?.subtitle ? (
            <p className="truncate text-xs text-muted-foreground">
              {selection.subtitle}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <ContextSidebarHeaderOutlet
            className="flex shrink-0 items-center gap-1 empty:hidden"
            testId="context-sidebar-header-actions"
          />
          <Button
            ariaLabel={translate('collapse')}
            data-testid="context-sidebar-close"
            icon={<PanelRightClose className="size-4" />}
            onClick={contextSidebar.close}
            size={ButtonSize.SM}
            tooltip={translate('collapse')}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
        </div>
      </div>
      <ContextSidebarOutlet
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto"
        testId="context-sidebar-outlet"
      />
    </div>
  );
}
