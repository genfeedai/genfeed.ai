'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

type DesktopRailProps = {
  children: ReactNode;
};

/**
 * Fixed app rail at the far left, under the top bar. It never collapses. It
 * sits on the window's own background with no border: the panel beside it
 * (menu, page and side panel) carries the only edge.
 */
export default function DesktopRail({ children }: DesktopRailProps) {
  const translateRail = useTranslations('common.appRail');

  return (
    <aside
      aria-label={translateRail('navigation')}
      data-testid="desktop-app-rail"
      className="fixed bottom-2 left-0 z-30 hidden w-[var(--desktop-rail-width)] flex-col md:flex"
      style={{
        top: 'calc(var(--desktop-titlebar-height) + var(--shell-topbar-offset, 0px))',
      }}
    >
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </aside>
  );
}
