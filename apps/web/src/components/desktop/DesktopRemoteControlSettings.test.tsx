import '@testing-library/jest-dom/vitest';
import { queryClientWrapper } from '@app-tests/query-client.harness';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DesktopRemoteControlSettings from './DesktopRemoteControlSettings';

const mocks = vi.hoisted(() => ({
  bridge: null as unknown,
  errorToast: vi.fn(),
}));

vi.mock('@/lib/desktop/runtime', () => ({
  getDesktopBridge: () => mocks.bridge,
}));
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: { getInstance: () => ({ error: mocks.errorToast }) },
}));
vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../tests/next-intl.stub'
  );
  const translate = translateFromCatalog('pages.desktopSettings.remoteControl');
  return { useTranslations: () => translate };
});

describe('DesktopRemoteControlSettings', () => {
  const setOn = vi.fn();
  let announce: (state: { isOn: boolean }) => void;
  const renderSwitch = async () => {
    render(<DesktopRemoteControlSettings />, { wrapper: queryClientWrapper() });
    const toggle = await screen.findByRole('switch', {
      name: 'Allow messages to this computer',
    });
    await waitFor(() => expect(toggle).toBeEnabled());
    return toggle;
  };

  beforeEach(() => {
    vi.resetAllMocks();
    mocks.bridge = {
      agentRemoteControl: {
        getState: async () => ({ isOn: false }),
        onStateChanged: (listener: typeof announce) => {
          announce = listener;
          return () => undefined;
        },
        setOn,
      },
    };
  });

  it.each([
    ['outside Desktop', null],
    ['in a Desktop without it', {}],
  ])('renders nothing %s', (_case, bridge) => {
    mocks.bridge = bridge;
    const { container } = render(<DesktopRemoteControlSettings />, {
      wrapper: queryClientWrapper(),
    });
    expect(container.firstChild).toBeNull();
  });

  it('stays off when the member declines at the computer', async () => {
    setOn.mockResolvedValue({ isOn: false });
    const toggle = await renderSwitch();

    fireEvent.click(toggle);

    await waitFor(() => expect(setOn).toHaveBeenCalledWith(true));
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).toHaveAttribute('aria-checked', 'false');
  });

  it('turns on, and off again when another client turned it off', async () => {
    setOn.mockResolvedValue({ isOn: true });
    const toggle = await renderSwitch();

    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'));

    act(() => announce({ isOn: false }));
    await waitFor(() =>
      expect(toggle).toHaveAttribute('aria-checked', 'false'),
    );
  });

  it('says so when the change fails', async () => {
    setOn.mockRejectedValue(new Error('offline'));
    fireEvent.click(await renderSwitch());

    await waitFor(() =>
      expect(mocks.errorToast).toHaveBeenCalledWith(
        'Could not change this setting. Try again.',
      ),
    );
  });
});
