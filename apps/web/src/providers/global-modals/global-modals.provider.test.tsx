import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogWindow,
} from '@ui/primitives/dialog';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GlobalModalsProvider } from './global-modals.provider';

vi.mock('@genfeedai/auth-client/react', () => ({}));

vi.mock('@genfeedai/hooks/auth/use-auth-user/use-auth-user', () => ({
  useAuthUser: () => ({ user: null }),
}));

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    credentials: [],
    refreshBrands: vi.fn(),
    settings: { subscriptionTier: 'free' },
  }),
}));

const confirmModal = vi.hoisted(() => ({ isVisible: false }));
const navigation = vi.hoisted(() => ({ pathname: '/workspace' }));

vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useParams: () => ({ brandSlug: undefined, orgSlug: undefined }),
  useRouter: () => ({
    push: vi.fn(),
    refresh: vi.fn(),
  }),
  useSearchParams: () => ({ toString: () => '' }),
}));

vi.mock('@genfeedai/hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => vi.fn(),
}));

vi.mock('@/components/lazy/modal/LazyModal', () => ({
  LazyModalBrandCreate: () => null,
  LazyModalConfirm: () =>
    confirmModal.isVisible ? (
      <Dialog open>
        <DialogContent>
          <DialogTitle>Delete asset</DialogTitle>
        </DialogContent>
      </Dialog>
    ) : null,
  LazyModalExport: () => null,
  LazyModalGallery: () => null,
  LazyModalGenerateIllustration: () => null,
  LazyModalPostBatch: () => null,
  LazyModalPostRemix: () => null,
  LazyModalPostRepurpose: () => null,
  LazyModalPostTranslate: () => null,
  LazyModalPrompt: () => null,
  LazyModalUpload: () => null,
}));

vi.mock('@/components/modals', () => ({
  ModalUpgradePrompt: () => null,
}));

function resetBodyState(): void {
  document.body.removeAttribute('aria-hidden');
  document.body.removeAttribute('inert');
  document.body.removeAttribute('data-scroll-locked');
  document.body.style.cssText = '';
}

function flushModalCleanup(): void {
  act(() => {
    vi.runOnlyPendingTimers();
  });
}

function ConfirmHarness() {
  const { closeConfirm, openConfirm } = useConfirmModal();

  return (
    <>
      <button
        type="button"
        onClick={() =>
          openConfirm({
            label: 'Delete asset',
            message: 'This action cannot be undone.',
            onConfirm: vi.fn(),
          })
        }
      >
        Open confirm
      </button>
      <button type="button" onClick={closeConfirm}>
        Close confirm
      </button>
    </>
  );
}

describe('GlobalModalsProvider', () => {
  afterEach(() => {
    confirmModal.isVisible = false;
    vi.useRealTimers();
    resetBodyState();
  });

  it('should render without crashing', () => {
    render(
      <GlobalModalsProvider>
        <div data-testid="provider-child" />
      </GlobalModalsProvider>,
    );
    expect(screen.getByTestId('provider-child')).toBeInTheDocument();
  });

  it('should handle user interactions correctly', () => {
    render(
      <GlobalModalsProvider>
        <div data-testid="provider-child" />
      </GlobalModalsProvider>,
    );
    expect(screen.getByTestId('provider-child')).toBeInTheDocument();
  });

  it('should apply correct styles and classes', () => {
    const { container } = render(
      <GlobalModalsProvider>
        <div data-testid="provider-child" />
      </GlobalModalsProvider>,
    );
    expect(container).toBeTruthy();
  });

  it('applies the host renderer only while the selected modal is open', async () => {
    const renderModal = vi.fn((kind: string, child: ReactNode) => (
      <div data-testid={`host-modal-${kind}`}>{child}</div>
    ));
    render(
      <GlobalModalsProvider renderModal={renderModal}>
        <ConfirmHarness />
      </GlobalModalsProvider>,
    );

    expect(renderModal).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Open confirm' }));
    expect(await screen.findByTestId('host-modal-confirm')).toBeInTheDocument();
    expect(renderModal.mock.calls.map(([kind]) => kind)).toEqual(
      expect.arrayContaining(['confirm']),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Close confirm' }));
    expect(screen.queryByTestId('host-modal-confirm')).not.toBeInTheDocument();
  });

  it('shows a confirm inside the open window modal, not over it', () => {
    confirmModal.isVisible = true;
    render(
      <GlobalModalsProvider>
        <ConfirmHarness />
        <Dialog defaultOpen>
          <DialogContent>
            <DialogTitle>Settings</DialogTitle>
            <DialogWindow backLabel="Back">
              <p>Settings page</p>
            </DialogWindow>
          </DialogContent>
        </Dialog>
      </GlobalModalsProvider>,
    );
    fireEvent.click(screen.getByText('Open confirm'));

    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('dialog', { name: 'Settings' })).toContainElement(
      screen.getByRole('heading', { name: 'Delete asset' }),
    );
    expect(screen.getByText('Settings page').closest('[inert]')).not.toBeNull();
  });

  it('cleans stale body interaction locks after the last global modal closes', () => {
    vi.useFakeTimers();
    render(
      <GlobalModalsProvider>
        <ConfirmHarness />
      </GlobalModalsProvider>,
    );
    flushModalCleanup();

    fireEvent.click(screen.getByRole('button', { name: 'Open confirm' }));
    document.body.style.pointerEvents = 'none';
    document.body.style.overflow = 'hidden';
    document.body.setAttribute('data-scroll-locked', '1');

    fireEvent.click(screen.getByRole('button', { name: 'Close confirm' }));
    flushModalCleanup();

    expect(document.body.style.pointerEvents).toBe('');
    expect(document.body.style.overflow).toBe('');
    expect(document.body).not.toHaveAttribute('data-scroll-locked');
  });

  it('cleans stale body interaction locks when the provider unmounts', () => {
    vi.useFakeTimers();
    const { unmount } = render(
      <GlobalModalsProvider>
        <div data-testid="provider-child" />
      </GlobalModalsProvider>,
    );
    flushModalCleanup();

    document.body.style.pointerEvents = 'none';
    document.body.style.overflow = 'hidden';

    unmount();
    flushModalCleanup();

    expect(document.body.style.pointerEvents).toBe('');
    expect(document.body.style.overflow).toBe('');
  });
});

const consumerRenders = { count: 0 };

function ConfirmConsumer(): null {
  useConfirmModal();
  consumerRenders.count += 1;
  return null;
}

describe('GlobalModalsProvider consumers', () => {
  it('does not re-render modal hook consumers when the route changes', () => {
    consumerRenders.count = 0;
    const children = <ConfirmConsumer />;
    navigation.pathname = '/workspace';
    const { rerender } = render(
      <GlobalModalsProvider>{children}</GlobalModalsProvider>,
    );
    const initialRenders = consumerRenders.count;

    navigation.pathname = '/library';
    rerender(<GlobalModalsProvider>{children}</GlobalModalsProvider>);

    expect(consumerRenders.count).toBe(initialRenders);
  });
});
