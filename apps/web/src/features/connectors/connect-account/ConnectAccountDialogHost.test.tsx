// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const dialog = vi.hoisted(() => ({
  close: vi.fn(),
  isOpen: true,
}));
const brandState = vi.hoisted(() => ({
  data: null as { credentials: unknown[]; id: string } | null,
}));

vi.mock('./use-connect-account-dialog', () => ({
  useConnectAccountDialog: () => ({
    close: dialog.close,
    isOpen: dialog.isOpen,
  }),
}));

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    refreshBrands: vi.fn(),
    selectedBrand: { id: 'brand-1', slug: 'moonrise' },
  }),
}));

vi.mock('@hooks/auth/use-authed-query/use-authed-query', () => ({
  useAuthedQuery: () => ({ data: brandState.data, refetch: vi.fn() }),
}));

vi.mock('@genfeedai/services/social/brands.service', () => ({
  BrandsService: { getInstance: vi.fn() },
}));

vi.mock('@app-i18n/AppPageIntlProvider', () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock(
  '@/features/brands/components/sidebar/BrandDetailSocialMediaCard',
  () => ({
    default: ({
      onConnectAccountModalOpenChange,
      variant,
    }: {
      onConnectAccountModalOpenChange: (isOpen: boolean) => void;
      variant: string;
    }) => (
      <div data-testid="connect-dialog" data-variant={variant}>
        <button
          onClick={() => onConnectAccountModalOpenChange(false)}
          type="button"
        >
          Dismiss
        </button>
      </div>
    ),
  }),
);

import ConnectAccountDialogHost from './ConnectAccountDialogHost';

describe('ConnectAccountDialogHost', () => {
  beforeEach(() => {
    dialog.close.mockReset();
    dialog.isOpen = true;
    brandState.data = { credentials: [], id: 'brand-1' };
  });

  it('renders nothing until the parameter asks for the dialog', () => {
    dialog.isOpen = false;
    render(<ConnectAccountDialogHost />);

    expect(screen.queryByTestId('connect-dialog')).toBeNull();
  });

  it('opens the Connect account dialog alone, not the Connectors modal', () => {
    render(<ConnectAccountDialogHost />);

    expect(screen.getByTestId('connect-dialog')).toHaveAttribute(
      'data-variant',
      'dialog',
    );
    expect(screen.queryByTestId('connectors-modal')).toBeNull();
  });

  it('waits for the brand before it shows the dialog', () => {
    brandState.data = null;
    render(<ConnectAccountDialogHost />);

    expect(screen.queryByTestId('connect-dialog')).toBeNull();
  });

  it('closes when the dialog is dismissed', () => {
    render(<ConnectAccountDialogHost />);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(dialog.close).toHaveBeenCalledTimes(1);
  });
});
