// @vitest-environment jsdom
'use client';

import { act, cleanup, render, screen } from '@testing-library/react';
import { ThemeProvider, useTheme } from 'next-themes';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ThemePreferenceSync from './theme-preference-sync';

const useCurrentUserMock = vi.fn();

vi.mock('@genfeedai/contexts/user/user-context/user-context', () => ({
  useCurrentUser: () => useCurrentUserMock(),
}));

let chooseTheme: (theme: string) => void = () => undefined;

function ActiveTheme(): ReactElement {
  const { setTheme, theme } = useTheme();
  chooseTheme = setTheme;
  return <output data-testid="active-theme">{theme}</output>;
}

function App(): ReactElement {
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
      <ThemePreferenceSync />
      <ActiveTheme />
    </ThemeProvider>
  );
}

function userWithTheme(theme: unknown): void {
  useCurrentUserMock.mockReturnValue({
    currentUser: { settings: { theme } },
  });
}

function activeTheme(): string | null {
  return screen.getByTestId('active-theme').textContent;
}

describe('ThemePreferenceSync', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        addEventListener: vi.fn(),
        addListener: vi.fn(),
        matches: false,
        media: '',
        removeEventListener: vi.fn(),
        removeListener: vi.fn(),
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('applies the stored account preference over a different cached theme', () => {
    localStorage.setItem('theme', 'dark');
    userWithTheme('light');

    render(<App />);

    expect(activeTheme()).toBe('light');
    expect(localStorage.getItem('theme')).toBe('light');
  });

  it('keeps the active theme when it already matches the account preference', () => {
    localStorage.setItem('theme', 'dark');
    userWithTheme('dark');

    render(<App />);

    expect(activeTheme()).toBe('dark');
  });

  it('keeps an optimistic local theme while the saved account value is unchanged', () => {
    localStorage.setItem('theme', 'dark');
    userWithTheme('dark');
    render(<App />);

    act(() => chooseTheme('light'));

    expect(activeTheme()).toBe('light');
  });

  it('applies a changed account preference after the local theme was edited', () => {
    localStorage.setItem('theme', 'dark');
    userWithTheme('dark');
    const view = render(<App />);
    act(() => chooseTheme('light'));

    userWithTheme('system');
    view.rerender(<App />);

    expect(activeTheme()).toBe('system');
  });

  it.each([undefined, null, 'sepia'])(
    'ignores %s as a stored theme and keeps the browser default',
    (theme) => {
      userWithTheme(theme);

      render(<App />);

      expect(activeTheme()).toBe('system');
    },
  );
});
