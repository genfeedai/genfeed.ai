import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DesktopStartupSettings from './DesktopStartupSettings';

const mocks = vi.hoisted(() => ({
  bridge: null as null | {
    app: {
      getLoginItemSettings: ReturnType<typeof vi.fn>;
      setLoginItemSettings: ReturnType<typeof vi.fn>;
    };
  },
  errorToast: vi.fn(),
}));

vi.mock('@/lib/desktop/runtime', () => ({
  getDesktopBridge: () => mocks.bridge,
}));
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: mocks.errorToast }),
  },
}));
vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../tests/next-intl.stub'
  );
  const translate = translateFromCatalog('pages.desktopSettings.startup');
  return { useTranslations: () => translate };
});

describe('DesktopStartupSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.bridge = null;
  });

  it('renders nothing outside Electron', () => {
    const { container } = render(<DesktopStartupSettings />);
    expect(container.firstChild).toBeNull();
  });

  it('defaults open at login to off and persists opt-in toggles', async () => {
    const getLoginItemSettings = vi
      .fn()
      .mockResolvedValue({ openAtLogin: false });
    const setLoginItemSettings = vi
      .fn()
      .mockResolvedValue({ openAtLogin: true });
    mocks.bridge = {
      app: { getLoginItemSettings, setLoginItemSettings },
    };

    render(<DesktopStartupSettings />);

    const toggle = await screen.findByRole('switch', {
      name: 'Open at login',
    });
    await waitFor(() => expect(toggle).not.toBeDisabled());
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(toggle);

    await waitFor(() =>
      expect(setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true }),
    );
    expect(toggle).toHaveAttribute('aria-checked', 'true');
  });
});
