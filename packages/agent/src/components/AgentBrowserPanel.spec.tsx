import { AgentBrowserButton } from '@genfeedai/agent/components/AgentBrowserButton';
import { AgentBrowserPanel } from '@genfeedai/agent/components/AgentBrowserPanel';
import { useDesktopBrowserPanelStore } from '@genfeedai/agent/stores/desktop-browser-panel.store';
import type {
  IDesktopBrowserBridge,
  IDesktopBrowserState,
} from '@genfeedai/contracts/desktop';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const IDLE: IDesktopBrowserState = {
  agentThreadId: null,
  canGoBack: false,
  canGoForward: false,
  isLoading: false,
  signedInSites: [],
  title: '',
  url: '',
};

describe('AgentBrowserPanel', () => {
  let publish: (state: IDesktopBrowserState) => void;
  const browser = {
    clearLogins: vi.fn(async () => true),
    getState: vi.fn(async () => IDLE),
    goBack: vi.fn(async () => undefined),
    goForward: vi.fn(async () => undefined),
    importLogins: vi.fn<IDesktopBrowserBridge['importLogins']>(),
    listImportSources: vi.fn<IDesktopBrowserBridge['listImportSources']>(),
    navigate: vi.fn(async () => undefined),
    onStateChanged: vi.fn((callback: typeof publish) => {
      publish = callback;
      return () => undefined;
    }),
    reload: vi.fn(async () => undefined),
    setBounds: vi.fn(async () => undefined),
  } satisfies IDesktopBrowserBridge;
  const desktop = window as unknown as { genfeedDesktop?: unknown };
  const show = async () => {
    render(
      <>
        <AgentBrowserButton threadId="thread-1" />
        <AgentBrowserPanel threadId="thread-1" />
      </>,
    );
    await act(async () => undefined);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        disconnect() {}
        observe() {}
        unobserve() {}
      },
    );
    document.elementFromPoint = () => null;
    useDesktopBrowserPanelStore.setState({
      agentThreadId: null,
      isOpen: false,
    });
    desktop.genfeedDesktop = { browser };
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete desktop.genfeedDesktop;
  });

  it('is absent outside Desktop', async () => {
    delete desktop.genfeedDesktop;
    await show();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('opens by itself for the agent of this conversation only', async () => {
    await show();
    act(() => publish({ ...IDLE, agentThreadId: 'thread-2' }));
    expect(screen.queryByTestId('agent-browser-panel')).not.toBeInTheDocument();

    act(() => publish({ ...IDLE, agentThreadId: 'thread-1' }));
    expect(screen.getByTestId('agent-browser-panel')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'The agent is using the browser',
    );

    // Hidden by the user, it stays hidden until the agent starts anew.
    fireEvent.click(screen.getByRole('button', { name: 'Browser' }));
    act(() => publish({ ...IDLE, agentThreadId: 'thread-1', title: 'X' }));
    expect(screen.queryByTestId('agent-browser-panel')).not.toBeInTheDocument();
    act(() => publish(IDLE));
    act(() => publish({ ...IDLE, agentThreadId: 'thread-1' }));
    expect(screen.getByTestId('agent-browser-panel')).toBeInTheDocument();
  });

  it('opens an address and says when it could not', async () => {
    browser.navigate.mockRejectedValueOnce(new Error('refused'));
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Browser' }));
    const address = screen.getByRole('textbox', { name: 'Address' });
    fireEvent.change(address, { target: { value: ' x.com ' } });
    fireEvent.submit(address);

    expect(browser.navigate).toHaveBeenCalledWith('x.com');
    expect(
      await screen.findByText(
        'That did not work. Check the address and try again.',
      ),
    ).toBeInTheDocument();
  });

  it('imports from the chosen profile and names the sites that are signed in', async () => {
    browser.listImportSources.mockResolvedValue([
      {
        id: 'brave',
        name: 'Brave',
        profiles: [
          { directory: 'Default', name: 'Personal' },
          { directory: 'Profile 1', name: 'Work' },
        ],
      },
    ]);
    browser.importLogins
      .mockResolvedValueOnce({ reason: 'keychain-denied', status: 'failed' })
      .mockResolvedValueOnce({
        importedCount: 9,
        signedInSites: ['linkedin', 'x'],
        skippedCount: 0,
        status: 'imported',
      });
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Browser' }));
    fireEvent.click(screen.getByRole('button', { name: 'Import logins' }));
    const work = await screen.findByRole('button', {
      name: 'Import from Brave · Work',
    });

    fireEvent.click(work);
    expect(
      await screen.findByText(
        'macOS did not allow it. Try again and choose Allow.',
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(work).toBeEnabled());
    fireEvent.click(work);

    expect(
      await screen.findByText('Signed in: LinkedIn, X'),
    ).toBeInTheDocument();
    expect(browser.importLogins).toHaveBeenLastCalledWith({
      profileDirectory: 'Profile 1',
      sourceId: 'brave',
    });
  });
});
