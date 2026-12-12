import { ButtonSize } from '@genfeedai/contracts';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CloudSyncIndicator from './CloudSyncIndicator';

const cloudSessionState = vi.hoisted(() => ({
  isConnected: false,
}));

vi.mock('@/hooks/useCloudSession', () => ({
  useCloudSession: () => cloudSessionState,
}));

vi.mock('@ui/primitives/button', () => ({
  Button: ({
    ariaLabel,
    children,
    className,
    onClick,
    size,
  }: {
    ariaLabel?: string;
    children: ReactNode;
    className?: string;
    onClick?: () => void;
    size?: string;
  }) => (
    <button
      type="button"
      aria-label={ariaLabel}
      className={className}
      data-size={size}
      onClick={onClick}
    >
      {children}
    </button>
  ),
}));

vi.mock('@ui/primitives/popover', () => ({
  Popover: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  PopoverContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  PopoverTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

describe('CloudSyncIndicator', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    cloudSessionState.isConnected = false;
    delete process.env.GENFEED_CLOUD;
    delete process.env.NEXT_PUBLIC_BETTER_AUTH_ENABLED;
    delete process.env.NEXT_PUBLIC_DESKTOP_SHELL;
    delete process.env.NEXT_PUBLIC_GENFEED_CLOUD;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, hostname: 'localhost' },
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
      writable: true,
    });
  });

  it('does not render on the hosted app hostname', () => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, hostname: 'app.genfeed.ai' },
      writable: true,
    });

    render(<CloudSyncIndicator />);

    expect(
      screen.queryByRole('button', { name: 'Cloud disconnected' }),
    ).not.toBeInTheDocument();
  });

  it('does not render when the cloud env uses the canonical numeric flag', () => {
    process.env.NEXT_PUBLIC_GENFEED_CLOUD = '1';

    render(<CloudSyncIndicator />);

    expect(
      screen.queryByRole('button', { name: 'Cloud disconnected' }),
    ).not.toBeInTheDocument();
  });

  it('renders for local hybrid mode', () => {
    render(<CloudSyncIndicator />);

    expect(
      screen.getByRole('button', { name: 'Cloud disconnected' }),
    ).toBeInTheDocument();
  });

  it('yields the cloud sync slot to the panel controls on phones', () => {
    render(<CloudSyncIndicator />);

    expect(
      screen.getByRole('button', { name: 'Cloud disconnected' }),
    ).toHaveClass('hidden', 'sm:inline-flex');
  });

  it('uses the shared icon button size like the other topbar controls', () => {
    render(<CloudSyncIndicator />);

    const button = screen.getByRole('button', { name: 'Cloud disconnected' });
    expect(button).toHaveAttribute('data-size', ButtonSize.ICON);
    expect(button).toHaveClass('size-8', 'shrink-0');
  });
});
