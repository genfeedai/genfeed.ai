// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import AppProviders from './AppProviders';

vi.mock('@/components/providers/ThemeCookieSync', () => ({
  default: () => null,
}));

vi.mock('next-themes', () => ({
  ThemeProvider: ({
    children,
    defaultTheme,
    enableSystem,
  }: {
    children: ReactNode;
    defaultTheme: string;
    enableSystem: boolean;
  }) => (
    <div
      data-testid="theme-provider"
      data-default-theme={defaultTheme}
      data-enable-system={String(enableSystem)}
    >
      {children}
    </div>
  ),
  useTheme: () => ({ theme: 'dark' }),
}));

vi.mock('@ui/primitives/toaster', () => ({
  Toaster: ({ theme }: { theme: string }) => (
    <div data-testid="toaster" data-theme={theme} />
  ),
}));

vi.mock('@ui/modals/system/error-debug/ModalErrorDebug', () => ({
  default: () => <div data-testid="modal-error-debug" />,
}));

describe('AppProviders', () => {
  it('renders children through the shared provider stack', () => {
    render(
      <AppProviders
        initialTheme="dark"
        includeLazyModalErrorDebug={false}
        includeToaster={false}
      >
        <div>Child content</div>
      </AppProviders>,
    );

    expect(screen.getByText('Child content')).toBeInTheDocument();
  });

  it('passes the configured theme through without requiring auth config', () => {
    render(
      <AppProviders
        initialTheme="light"
        enableSystem
        includeLazyModalErrorDebug={false}
        includeToaster={false}
      >
        <div>Light child</div>
      </AppProviders>,
    );

    expect(screen.getByText('Light child')).toBeInTheDocument();
  });

  it('enables System by default and preserves a System preference', () => {
    render(
      <AppProviders
        initialTheme="system"
        includeLazyModalErrorDebug={false}
        includeToaster={false}
      >
        <div>System child</div>
      </AppProviders>,
    );

    expect(screen.getByTestId('theme-provider')).toHaveAttribute(
      'data-default-theme',
      'system',
    );
    expect(screen.getByTestId('theme-provider')).toHaveAttribute(
      'data-enable-system',
      'true',
    );
  });

  it('themes notifications with the active preference', () => {
    render(
      <AppProviders initialTheme="system" includeLazyModalErrorDebug={false}>
        <div>Notifications</div>
      </AppProviders>,
    );

    expect(screen.getByTestId('toaster')).toHaveAttribute('data-theme', 'dark');
  });

  // next/dynamic({ ssr: false }) asks React for a browser-only render, which
  // Next's instant-navigation validation reports as "Could not validate
  // `instant`" on every route in development. The debug modal must render
  // nothing on the server and mount after hydration instead.
  it('keeps the error debug modal out of the server render', () => {
    const html = renderToString(
      <AppProviders initialTheme="dark" includeToaster={false}>
        <div>Server child</div>
      </AppProviders>,
    );

    expect(html).toContain('Server child');
    expect(html).not.toContain('modal-error-debug');
  });

  it('mounts the error debug modal after hydration', async () => {
    render(
      <AppProviders initialTheme="dark" includeToaster={false}>
        <div>Child</div>
      </AppProviders>,
    );

    expect(await screen.findByTestId('modal-error-debug')).toBeInTheDocument();
  });

  it('skips the error debug modal when a surface opts out', () => {
    render(
      <AppProviders
        initialTheme="dark"
        includeLazyModalErrorDebug={false}
        includeToaster={false}
      >
        <div>Child</div>
      </AppProviders>,
    );

    expect(screen.queryByTestId('modal-error-debug')).not.toBeInTheDocument();
  });

  // Unit tests cannot see Next's validation worker, so guard the cause itself.
  it('does not use next/dynamic in the root layout provider stack', () => {
    const source = readFileSync(join(__dirname, 'AppProviders.tsx'), 'utf8');

    expect(source).not.toMatch(/from 'next\/dynamic'/);
  });
});
