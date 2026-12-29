import { nativeThemeColors } from '@genfeedai/ui/semantic/mobile';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRouter } from 'expo-router';
import { Alert } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useMobileAuth } from '@/contexts/auth-context';
import { ApiRequestError } from '@/services/api/base-http.service';
import { mobileSettingsService } from '@/services/api/settings.service';

const { setPreferenceMock, useMobileThemeMock } = vi.hoisted(() => ({
  setPreferenceMock: vi.fn(),
  useMobileThemeMock: vi.fn(),
}));

vi.mock('@/contexts/theme-context', () => ({
  useMobileTheme: useMobileThemeMock,
}));

import More from '@/app/(protected)/(tabs)/more';

/** The alert on screen, as the person reads it. */
function shownAlert() {
  const [title, message, buttons = []] =
    vi.mocked(Alert.alert).mock.calls.at(-1) ?? [];
  return { title, message, buttons };
}

describe('mobile More', () => {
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
    render(<More />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    const { title, message, buttons } = shownAlert();
    expect(title).toBe('Delete your account?');
    expect(message).toContain('Shared workspace content stays');
    expect(buttons.map(({ text, style }) => [text, style])).toEqual([
      ['Cancel', 'cancel'],
      ['Request deletion', 'destructive'],
    ]);
    expect(request).not.toHaveBeenCalled();
    request.mockRestore();
  });

  it.each([
    ['accepted', undefined, 'Deletion requested'],
    [
      'refused until ownership moves',
      new ApiRequestError(409, 'Conflict', null),
      'Transfer ownership first',
    ],
    ['not sent', new Error('offline'), 'Couldn’t request deletion'],
  ])('says so when the request is %s', async (_name, failure, title) => {
    const request = vi.spyOn(mobileSettingsService, 'requestAccountDeletion');
    if (failure) request.mockRejectedValue(failure);
    else request.mockResolvedValue(undefined);
    vi.mocked(useMobileAuth).mockReturnValueOnce({
      ...useMobileAuth(),
      getToken: async () => 'token',
    });
    render(<More />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    shownAlert()
      .buttons.find((button) => button.style === 'destructive')
      ?.onPress?.();
    await waitFor(() => expect(shownAlert().title).toBe(title));
    expect(request).toHaveBeenCalledWith('token');
    request.mockRestore();
  });

  it('keeps the Library, account, legal pages and sign out, and leaves the rest to the web', () => {
    const push = vi.fn();
    vi.mocked(useRouter).mockReturnValue({ ...useRouter(), push });
    render(<More />);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(
      screen.getAllByRole('button').map((button) => button.textContent),
    ).toEqual([
      'Library',
      'Notifications',
      'Privacy Policy',
      'Terms of Service',
      'Sign out',
      'Delete account',
    ]);
    for (const [label, route] of [
      ['Library', '/library'],
      ['Notifications', '/notifications'],
      ['Privacy Policy', '/legal/privacy'],
      ['Terms of Service', '/legal/terms'],
    ] as const) {
      fireEvent.click(screen.getByRole('button', { name: label }));
      expect(push).toHaveBeenLastCalledWith(route);
    }
  });

  it('offers accessible System, Light, and Dark appearance controls', () => {
    render(<More />);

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
    render(<More />);

    fireEvent.click(screen.getByRole('radio', { name: 'Light appearance' }));

    await waitFor(() => {
      expect(setPreferenceMock).toHaveBeenCalledWith('light');
    });
  });
});
