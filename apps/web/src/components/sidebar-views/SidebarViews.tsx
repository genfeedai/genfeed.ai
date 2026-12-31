'use client';

import { useContextSidebar } from '@contexts/ui/context-sidebar-context';
import type { ContextSidebarView } from '@genfeedai/props/ui/context-sidebar.props';
import { useLayoutEffect, useRef } from 'react';
import SidebarViewSwitcher from './SidebarViewSwitcher';

interface SidebarViewsProps<TView extends string> {
  readonly activeView: TView;
  /** Names the group for screen readers. */
  readonly label: string;
  readonly onViewChange: (view: TView) => void;
  readonly testId?: string;
  readonly views: readonly (ContextSidebarView & { readonly id: TView })[];
}

/**
 * Tells the sidebar which views the selected record has. The side panel shows
 * them as tabs; every other host shows a row of icon buttons.
 */
export default function SidebarViews<TView extends string>({
  activeView,
  label,
  onViewChange,
  testId,
  views,
}: SidebarViewsProps<TView>): React.JSX.Element | null {
  const registerViews = useContextSidebar()?.registerViews;
  const latestRef = useRef({ onViewChange, views });
  // A page builds its views on every render; only a real change registers.
  const viewsKey = JSON.stringify(views.map((view) => [view.id, view.label]));
  const change = (id: string) => latestRef.current.onViewChange(id as TView);

  useLayoutEffect(() => {
    latestRef.current = { onViewChange, views };
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: viewsKey stands for the views, which are new objects on every render
  useLayoutEffect(
    () =>
      registerViews?.({
        activeView,
        label,
        onViewChange: change,
        testId,
        views: latestRef.current.views,
      }),
    [activeView, label, registerViews, testId, viewsKey],
  );

  // Outside the app frame there is no host to show them.
  return registerViews ? null : (
    <SidebarViewSwitcher
      activeView={activeView}
      label={label}
      onViewChange={change}
      testId={testId}
      views={views}
    />
  );
}
