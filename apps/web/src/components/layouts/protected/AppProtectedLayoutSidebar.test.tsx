import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { SidebarCloseContext } from '@/components/shell/app-sidebar/sidebar-close.context';
import type AppSidebar from '@/components/shell/menus/AppSidebar';
import AppProtectedLayoutSidebar from './AppProtectedLayoutSidebar';

const openModal = vi.hoisted(() => vi.fn());
vi.mock('@helpers/ui/modal/modal.helper', () => ({ openModal }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/test-org/brand-1/workspace/overview',
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@genfeedai/hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => path }),
}));
vi.mock('@/hooks/ui/use-is-desktop-client/use-is-desktop-client', () => ({
  useIsDesktopClient: () => false,
}));
vi.mock('./useOpenTaskComposer', () => ({
  useOpenTaskComposer: () => vi.fn(),
}));
vi.mock('@/components/shell/menus/AppSidebar', () => ({
  default: ({
    onClose,
    items,
    primaryAction,
  }: ComponentProps<typeof AppSidebar>) => (
    <>
      {' '}
      {primaryAction && (
        <button type="button" onClick={primaryAction.onClick}>
          {primaryAction.label}
        </button>
      )}{' '}
      <button type="button" onClick={onClose}>
        {items[0]?.label}
      </button>
    </>
  ),
}));

const baseProps: ComponentProps<typeof AppProtectedLayoutSidebar> = {
  isAdminRoute: false,
  isAnalyticsRoute: false,
  isLibraryRoute: false,
  isOrgRoute: false,
  isPublishingRoute: false,
  isDiscoveryRoute: false,
  isSettingsRoute: false,
  isStudioRoute: false,
  isAutomationRoute: false,
  adminMenuItems: [],
  analyticsMenuItems: [],
  libraryMenuItems: [],
  menuItems: [{ href: '/publishing/posts', label: 'Posts' }],
  orgMenuItems: [],
  publishingMenuItems: [{ href: '/publishing/posts', label: 'Posts' }],
  discoveryMenuItems: [],
  secondaryMenuItems: [],
  settingsMenuItems: [],
  studioMenuItems: [],
  automationMenuItems: [],
  messagesMenuItems: [],
};

describe('mobile module navigation', () => {
  it.each([true, false])(
    'closes the drawer for publishing surface=%s',
    (isPublishingRoute) => {
      const onClose = vi.fn();
      render(
        <AppProtectedLayoutSidebar
          {...baseProps}
          isPublishingRoute={isPublishingRoute}
          onClose={onClose}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Posts' }));
      expect(onClose).toHaveBeenCalledOnce();
    },
  );
});

it('opens the post composer from the Publishing primary action only', () => {
  const { rerender } = render(
    <AppProtectedLayoutSidebar {...baseProps} isPublishingRoute />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'newPost' }));
  expect(openModal).toHaveBeenCalledWith('modal-post-compose');
  rerender(<AppProtectedLayoutSidebar {...baseProps} isLibraryRoute />);
  expect(screen.queryByRole('button', { name: 'newPost' })).toBeNull();
});

it('closes the phone drawer when the post composer opens over it', () => {
  const onClose = vi.fn();
  render(
    <SidebarCloseContext.Provider value={onClose}>
      <AppProtectedLayoutSidebar {...baseProps} isPublishingRoute />
    </SidebarCloseContext.Provider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'newPost' }));
  expect(onClose).toHaveBeenCalledOnce();
});
