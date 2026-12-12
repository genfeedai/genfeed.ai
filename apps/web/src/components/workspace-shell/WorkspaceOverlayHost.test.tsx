import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { getWorkspaceShellOverlayRegistration } from '@/lib/workspace-shell/workspace-shell-registry';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@/features/library-remix/LibraryPickerOverlay', () => ({
  default: ({
    onSelect,
  }: {
    onSelect: (reference: {
      brandId: string;
      kind: 'ingredient';
      organizationId: string;
      recordId: string;
      serializer: 'ingredient';
    }) => void;
  }) => (
    <button
      type="button"
      onClick={() =>
        onSelect({
          brandId: 'brand-1',
          kind: 'ingredient',
          organizationId: 'org-1',
          recordId: 'ingredient-1',
          serializer: 'ingredient',
        })
      }
    >
      Select Library source
    </button>
  ),
}));

import WorkspaceOverlayHost from './WorkspaceOverlayHost';

describe('WorkspaceOverlayHost', () => {
  it('renders one coherently named trusted dialog and dismisses through its owner', () => {
    const onDismiss = vi.fn();
    const returnFocusRef = createRef<HTMLElement>();
    const registration = getWorkspaceShellOverlayRegistration('notifications');

    render(
      <WorkspaceOverlayHost
        fallbackFocusRef={createRef<HTMLElement>()}
        isOpen
        onDismiss={onDismiss}
        overlay={{
          key: 'notifications',
          parameters: {},
        }}
        registration={registration}
        returnFocusRef={returnFocusRef}
      />,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Notifications' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /review workspace notifications without leaving the active conversation/i,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('No content configured for this overlay.'),
    ).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('restores the connected invoking control after dialog close', async () => {
    const returnFocusRef = createRef<HTMLElement>();
    const invoker = document.createElement('button');
    document.body.append(invoker);
    returnFocusRef.current = invoker;
    const focusSpy = vi.spyOn(invoker, 'focus');
    const props = {
      fallbackFocusRef: createRef<HTMLElement>(),
      onDismiss: vi.fn(),
      overlay: { key: 'notifications', parameters: {} },
      registration: getWorkspaceShellOverlayRegistration('notifications'),
      returnFocusRef,
    } as const;

    const { rerender } = render(<WorkspaceOverlayHost {...props} isOpen />);
    rerender(<WorkspaceOverlayHost {...props} isOpen={false} />);

    await waitFor(() =>
      expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true }),
    );
    expect(returnFocusRef.current).toBeNull();
    invoker.remove();
  });

  it('restores the shell primary region when the invoker was removed', async () => {
    const returnFocusRef = createRef<HTMLElement>();
    const fallbackFocusRef = createRef<HTMLElement>();
    const removedInvoker = document.createElement('button');
    const primaryRegion = document.createElement('main');
    document.body.append(primaryRegion);
    returnFocusRef.current = removedInvoker;
    fallbackFocusRef.current = primaryRegion;
    const focusSpy = vi.spyOn(primaryRegion, 'focus');
    const props = {
      fallbackFocusRef,
      onDismiss: vi.fn(),
      overlay: { key: 'notifications', parameters: {} },
      registration: getWorkspaceShellOverlayRegistration('notifications'),
      returnFocusRef,
    } as const;

    const { rerender } = render(<WorkspaceOverlayHost {...props} isOpen />);
    rerender(<WorkspaceOverlayHost {...props} isOpen={false} />);

    await waitFor(() =>
      expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true }),
    );
    expect(returnFocusRef.current).toBeNull();
    primaryRegion.remove();
  });

  it('opens centered over the page, never as a side sheet', () => {
    render(
      <WorkspaceOverlayHost
        fallbackFocusRef={createRef<HTMLElement>()}
        isOpen
        onDismiss={vi.fn()}
        overlay={{ key: 'notifications', parameters: {} }}
        registration={getWorkspaceShellOverlayRegistration('notifications')}
        returnFocusRef={createRef<HTMLElement>()}
      />,
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog.className).toContain('-translate-x-1/2');
    expect(dialog.className).not.toContain('gen-dialog-panel-right');
    expect(
      screen.queryByTestId('workspace-overlay-composer-slot'),
    ).not.toBeInTheDocument();
  });

  it('renders nothing for unresolved or untrusted overlay state', () => {
    render(
      <WorkspaceOverlayHost
        fallbackFocusRef={createRef<HTMLElement>()}
        isOpen
        onDismiss={vi.fn()}
        overlay={null}
        registration={null}
        returnFocusRef={createRef<HTMLElement>()}
      />,
    );

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('renders product-owned content inside the trusted host boundary', () => {
    render(
      <WorkspaceOverlayHost
        content={<div>Authorized workflow choices</div>}
        fallbackFocusRef={createRef<HTMLElement>()}
        isOpen
        onDismiss={vi.fn()}
        overlay={{ key: 'workflow-picker', parameters: {} }}
        registration={getWorkspaceShellOverlayRegistration('workflow-picker')}
        returnFocusRef={createRef<HTMLElement>()}
      />,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Authorized workflow choices')).toBeVisible();
    expect(
      screen.queryByText('No content configured for this overlay.'),
    ).toBeNull();
  });

  it('renders the trusted Library adapter and returns the canonical reference', () => {
    const onSelectLibraryReference = vi.fn();

    render(
      <WorkspaceOverlayHost
        fallbackFocusRef={createRef<HTMLElement>()}
        isOpen
        onDismiss={vi.fn()}
        onSelectLibraryReference={onSelectLibraryReference}
        overlay={{ key: 'library-picker', parameters: {} }}
        registration={getWorkspaceShellOverlayRegistration('library-picker')}
        returnFocusRef={createRef<HTMLElement>()}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Select Library source',
      }),
    );

    expect(onSelectLibraryReference).toHaveBeenCalledWith({
      brandId: 'brand-1',
      kind: 'ingredient',
      organizationId: 'org-1',
      recordId: 'ingredient-1',
      serializer: 'ingredient',
    });
  });
});
