import { nativeThemeColors } from '@genfeedai/ui/semantic/mobile';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRouter } from 'expo-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { setPreferenceMock, useMobileThemeMock } = vi.hoisted(() => ({
  setPreferenceMock: vi.fn(),
  useMobileThemeMock: vi.fn(),
}));

vi.mock('@/contexts/theme-context', () => ({
  useMobileTheme: useMobileThemeMock,
}));

import Settings from '@/app/(protected)/(tabs)/settings';

describe('mobile Settings', () => {
  beforeEach(() => {
    setPreferenceMock.mockReset();
    setPreferenceMock.mockResolvedValue(undefined);
    useMobileThemeMock.mockReturnValue({
      colors: nativeThemeColors.dark,
      preference: 'system',
      resolvedTheme: 'dark',
      setPreference: setPreferenceMock,
    });
  });

  it('keeps the account, legal pages and sign out, and leaves the rest to the web', () => {
    const push = vi.fn();
    vi.mocked(useRouter).mockReturnValue({ ...useRouter(), push });
    render(<Settings />);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(
      screen.getAllByRole('button').map((button) => button.textContent),
    ).toEqual([
      'Notifications',
      'Privacy Policy',
      'Terms of Service',
      'Sign out',
    ]);
    for (const [label, route] of [
      ['Notifications', '/notifications'],
      ['Privacy Policy', '/legal/privacy'],
      ['Terms of Service', '/legal/terms'],
    ] as const) {
      fireEvent.click(screen.getByRole('button', { name: label }));
      expect(push).toHaveBeenLastCalledWith(route);
    }
  });

  it('offers accessible System, Light, and Dark appearance controls', () => {
    render(<Settings />);

    expect(
      screen
        .getByRole('radio', { name: 'System appearance' })
        .getAttribute('aria-checked'),
    ).toBe('true');
    expect(
      screen.getByRole('radio', { name: 'Light appearance' }),
    ).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Dark appearance' })).toBeTruthy();
  });

  it('applies the selected preference', async () => {
    render(<Settings />);

    fireEvent.click(screen.getByRole('radio', { name: 'Light appearance' }));

    await waitFor(() => {
      expect(setPreferenceMock).toHaveBeenCalledWith('light');
    });
  });
});
