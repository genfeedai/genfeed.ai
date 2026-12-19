import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { createPortal } from 'react-dom';
import { describe, expect, it, vi } from 'vitest';
import { SidebarCloseContext } from '@/components/shell/app-sidebar/sidebar-close.context';
import {
  useWorkspaceNavPanel,
  WorkspaceNavPanelProvider,
  WorkspaceNavPanelTarget,
} from './WorkspaceNavPanelContext';

function ConversationList() {
  const panel = useWorkspaceNavPanel();
  return (
    <>
      {panel?.portalTargets.map((target, index) =>
        createPortal(
          <nav aria-label="Conversations">Selected customer</nav>,
          target.element,
          String(index),
        ),
      )}
    </>
  );
}

function Shell({ mobile }: { mobile: boolean }) {
  return (
    <StrictMode>
      <WorkspaceNavPanelProvider>
        <div data-testid="desktop">
          <WorkspaceNavPanelTarget />
        </div>
        {mobile ? (
          <div data-testid="mobile" hidden>
            <WorkspaceNavPanelTarget />
          </div>
        ) : null}
        <ConversationList />
      </WorkspaceNavPanelProvider>
    </StrictMode>
  );
}

function CloseButtons() {
  const panel = useWorkspaceNavPanel();
  return panel?.portalTargets.map((target, index) =>
    createPortal(
      <button onClick={target.onClose} type="button">
        {target.onClose ? 'Drawer row' : 'Desktop row'}
      </button>,
      target.element,
      String(index),
    ),
  );
}

describe('workspace navigation portals', () => {
  it('keeps desktop content visible when a hidden mobile target mounts or unmounts', () => {
    const { rerender } = render(<Shell mobile />);
    expect(
      within(screen.getByTestId('desktop')).getByRole('navigation', {
        name: 'Conversations',
      }),
    ).toHaveTextContent('Selected customer');
    expect(
      within(screen.getByTestId('mobile')).getByRole('navigation', {
        hidden: true,
      }),
    ).toHaveTextContent('Selected customer');
    rerender(<Shell mobile={false} />);
    expect(
      screen.getAllByRole('navigation', { name: 'Conversations' }),
    ).toHaveLength(1);
    rerender(<Shell mobile />);
    expect(
      within(screen.getByTestId('desktop')).getByRole('navigation', {
        name: 'Conversations',
      }),
    ).toBeVisible();
  });

  it('hands the list the close of the drawer it is in, and none on desktop', () => {
    const tree = (onClose: () => void) => (
      <WorkspaceNavPanelProvider>
        <WorkspaceNavPanelTarget />
        <SidebarCloseContext.Provider value={onClose}>
          <WorkspaceNavPanelTarget />
        </SidebarCloseContext.Provider>
        <CloseButtons />
      </WorkspaceNavPanelProvider>
    );
    const firstClose = vi.fn();
    const nextClose = vi.fn();
    const { rerender } = render(tree(firstClose));
    const row = screen.getByRole('button', { name: 'Drawer row' });
    fireEvent.click(screen.getByRole('button', { name: 'Desktop row' }));
    expect(firstClose).not.toHaveBeenCalled();
    fireEvent.click(row);
    expect(firstClose).toHaveBeenCalledOnce();

    // A new close function must not rebuild the list: it would lose its scroll.
    rerender(tree(nextClose));
    expect(screen.getByRole('button', { name: 'Drawer row' })).toBe(row);
    fireEvent.click(row);
    expect(nextClose).toHaveBeenCalledOnce();
  });
});
