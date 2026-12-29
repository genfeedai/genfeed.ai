import type { ReactElement, ReactNode } from 'react';

/**
 * The end of the top bar, over the side panel's own header row. It is as wide
 * as the open panel, so the page's controls end where the page does, and the
 * panel's controls keep the window's corner whether it is open or shut.
 */
export default function TopbarPanelHeader({
  children,
}: {
  children: ReactNode;
}): ReactElement {
  return (
    <div
      className="flex h-full shrink-0 items-center justify-end md:min-w-[var(--workspace-inspector-width,0px)] md:pl-1 md:pr-2"
      data-testid="topbar-panel-header"
    >
      <div className="pointer-events-auto flex items-center gap-1">
        {children}
      </div>
    </div>
  );
}
