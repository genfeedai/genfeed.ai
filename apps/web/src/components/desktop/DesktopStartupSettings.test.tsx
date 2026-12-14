import '@testing-library/jest-dom/vitest';
import { queryClientWrapper } from '@app-tests/query-client.harness';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DesktopStartupSettings from './DesktopStartupSettings';

const mocks = vi.hoisted(() => ({
  bridge: null as null | {
    app: {
      getLoginItemSettings: () => Promise<{ openAtLogin: boolean }>;
      setLoginItemSettings: (input: {
        openAtLogin: boolean;
      }) => Promise<{ openAtLogin: boolean }>;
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
    const { container } = render(<DesktopStartupSettings />, {
      wrapper: queryClientWrapper(),
    });
    expect(container.firstChild).toBeNull();
  });

  it('defaults open at login to off and persists opt-in toggles', async () => {
    let persisted = false;
    mocks.bridge = {
      app: {
        getLoginItemSettings: async () => ({ openAtLogin: persisted }),
        setLoginItemSettings: async ({ openAtLogin }) => {
          persisted = openAtLogin;
          return { openAtLogin: persisted };
        },
      },
    };

    render(<DesktopStartupSettings />, { wrapper: queryClientWrapper() });

    const toggle = await screen.findByRole('switch', {
      name: 'Open at login',
    });
    await waitFor(() => expect(toggle).not.toBeDisabled());
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(toggle);

    await waitFor(() => expect(persisted).toBe(true));
    expect(toggle).toHaveAttribute('aria-checked', 'true');
  });
});
