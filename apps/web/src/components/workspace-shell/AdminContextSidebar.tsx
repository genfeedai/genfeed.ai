'use client';

import { useContextSidebar } from '@contexts/ui/context-sidebar-context';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Drawer, DrawerContent } from '@ui/primitives/drawer';
import { useTranslations } from 'next-intl';
import { useLayoutEffect, useRef } from 'react';
import {
  SIDEBAR_TRANSITION_DURATION_MS,
  SIDEBAR_TRANSITION_EASING,
} from '@/components/layouts/app/app-layout.utils';
import {
  WorkspaceContextSidebarDrawerBody,
  WorkspaceContextSidebarRail,
} from './WorkspaceContextSidebar';

const ADMIN_SIDEBAR_WIDTH = 384;

/**
 * The right context sidebar for admin pages. The workspace shell mounts it for
 * the app; admin is a separate control plane without that shell, so its tables
 * and details get the same column here: a fixed rail from `md`, a drawer on phones.
 * Publishes its width the way the shell does, so the topbar and content panel
 * make room for it.
 */
export default function AdminContextSidebar() {
  const contextSidebar = useContextSidebar();
  const translate = useTranslations('common.contextSidebar');
  const railRef = useRef<HTMLElement>(null);
  const activeSidebar = contextSidebar?.selection ? contextSidebar : null;
  const isOpen = activeSidebar?.isOpen ?? false;

  useLayoutEffect(() => {
    const layoutRoot = railRef.current?.closest<HTMLElement>(
      '[data-shell-chrome="true"]',
    );

    if (!layoutRoot) {
      return;
    }

    layoutRoot.style.setProperty(
      '--workspace-inspector-width',
      `${isOpen ? ADMIN_SIDEBAR_WIDTH : 0}px`,
    );
    layoutRoot.style.setProperty(
      '--workspace-inspector-transition-duration',
      `${SIDEBAR_TRANSITION_DURATION_MS}ms`,
    );

    return () => {
      layoutRoot.style.removeProperty('--workspace-inspector-width');
      layoutRoot.style.removeProperty(
        '--workspace-inspector-transition-duration',
      );
    };
  }, [isOpen]);

  if (!contextSidebar) {
    return null;
  }

  return (
    <>
      <aside
        aria-hidden={activeSidebar ? undefined : true}
        aria-label={translate('label')}
        className={cn(
          'fixed z-30 hidden min-h-0 flex-col overflow-hidden bg-background md:flex',
          isOpen && 'border-l border-border',
        )}
        data-motion="layout"
        inert={!isOpen}
        ref={railRef}
        // Inside the shell's panel, under the top bar (insets set from `md`).
        style={{
          borderBottomRightRadius: 'var(--shell-panel-radius, 0px)',
          borderTopRightRadius: 'var(--shell-panel-radius, 0px)',
          bottom: 'var(--shell-panel-bottom, 0px)',
          right: 'var(--shell-panel-right, 0px)',
          top: 'calc(var(--desktop-titlebar-height) + var(--shell-panel-top, 0px))',
          transition: `width ${SIDEBAR_TRANSITION_DURATION_MS}ms ${SIDEBAR_TRANSITION_EASING}`,
          width: isOpen ? ADMIN_SIDEBAR_WIDTH : 0,
        }}
      >
        <div
          className="absolute inset-y-0 right-0 flex min-h-0 flex-col"
          style={{ width: ADMIN_SIDEBAR_WIDTH }}
        >
          <div className="flex min-h-0 flex-1 flex-col" hidden={!activeSidebar}>
            <WorkspaceContextSidebarRail contextSidebar={contextSidebar} />
          </div>
        </div>
      </aside>

      <Drawer
        open={activeSidebar?.isMobileOpen ?? false}
        onOpenChange={(isDrawerOpen: boolean) => {
          if (isDrawerOpen) {
            activeSidebar?.setIsMobileOpen(true);
          } else {
            activeSidebar?.close();
          }
        }}
      >
        <DrawerContent className="max-h-[85vh]">
          {activeSidebar ? (
            <WorkspaceContextSidebarDrawerBody contextSidebar={activeSidebar} />
          ) : null}
        </DrawerContent>
      </Drawer>
    </>
  );
}
