import { nativeThemeColors } from '@genfeedai/ui/semantic/mobile';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRouter } from 'expo-router';
import { Alert } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mobileSettingsService } from '@/services/api/settings.service';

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

  it('requires explicit confirmation before requesting deletion', () => {
    const request = vi
      .spyOn(mobileSettingsService, 'requestAccountDeletion')
      .mockResolvedValue(undefined);
    render(<Settings />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    expect(Alert.alert).toHaveBeenCalledWith(
      'Delete your account?',
      expect.stringContaining('Shared workspace content stays'),
      [
        expect.objectContaining({ style: 'cancel' }),
        expect.objectContaining({
          style: 'destructive',
          onPress: expect.any(Function),
        }),
      ],
    );
    expect(request).not.toHaveBeenCalled();
    request.mockRestore();
  });
  it('keeps native apps and social account settings together', () => {
    const push = vi.fn();
    vi.mocked(useRouter).mockReturnValue({ ...useRouter(), push });
    render(<Settings />);
    for (const [label, path] of [
      ['Privacy Policy', '/legal/privacy'],
      ['Terms of Service', '/legal/terms'],
    ] as const) {
      fireEvent.click(screen.getByRole('link', { name: label }));
      expect(push).toHaveBeenLastCalledWith(path);
    }
    expect(
      screen.getAllByRole('button').map((button) => button.textContent),
    ).toEqual([
      'Review',
      'Analytics',
      'Social accounts',
      'Sign out',
      'Delete account',
    ]);
    for (const [label, route] of [
      ['Social accounts', '/connections'],
      ['Review', '/review'],
      ['Analytics', '/analytics'],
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
