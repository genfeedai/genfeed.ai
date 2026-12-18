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

  it('opens every pinned tool through the native router', () => {
    const push = vi.fn();
    vi.mocked(useRouter).mockReturnValue({ ...useRouter(), push });
    render(<Settings />);
    for (const label of [
      'Create',
      'Review',
      'Analytics',
      'Workspace',
      'Discovery',
      'Ads',
      'Messages',
      'Playground',
      'Newsletter',
      'Storyboard',
      'Turbo',
      'Motion',
      'Clipper',
      'Editor',
      'Workflows',
      'Publishing',
      'All apps',
    ]) {
      fireEvent.click(screen.getByRole('button', { name: label }));
      expect(push.mock.lastCall?.[0]).toMatch(/^\/(?:tools\/)?[a-z-]+$/);
      push.mockClear();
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
