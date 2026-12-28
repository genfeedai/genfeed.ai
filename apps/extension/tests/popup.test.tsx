import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  workspace: {
    status: 'ready',
    snapshot: {
      userId: 'user-1',
      organizationLabel: 'Demo',
      brandId: 'brand-1',
      brands: [{ id: 'brand-1', label: 'Vincent' }],
    },
  } as unknown,
  select: vi.fn().mockResolvedValue(undefined),
  reload: vi.fn().mockResolvedValue(undefined),
  clear: vi.fn(),
  signOut: vi.fn(),
  isLoaded: true,
}));
vi.mock('~hooks/use-workspace', () => ({
  useWorkspace: () => mocks.workspace,
}));
vi.mock('~services/workspace.service', () => ({
  loadWorkspace: mocks.reload,
  getWorkspaceState: () => mocks.workspace,
  subscribeWorkspace: vi.fn(),
  selectWorkspaceBrand: mocks.select,
}));
vi.mock('~hooks/use-brand-voice', () => ({ useBrandVoice: vi.fn() }));
vi.mock('@genfeedai/auth-client/react', () => ({
  useAuth: () => ({ isLoaded: mocks.isLoaded, signOut: mocks.signOut }),
}));
vi.mock('~services/auth.service', () => ({
  authService: { clearToken: mocks.clear },
}));
vi.mock('~hooks/use-extension-theme', () => ({
  useExtensionTheme: () => true,
}));
vi.mock('~hooks/use-account-theme-sync', () => ({
  useAccountThemeSync: vi.fn(),
}));
vi.mock('~components/pages/LoginPage', () => ({
  default: () => <div>Login Page</div>,
}));
vi.mock('~style.css', () => ({}));
vi.mock('next/image', () => ({
  default: (props: Record<string, unknown>) => (
    <img {...props} alt={String(props.alt ?? '')} />
  ),
}));

import { metaLineText } from '@ui/typography/meta-line.testing';
import { useBrandStore } from '~store/use-brand-store';
import { useSettingsStore } from '~store/use-settings-store';
import Popup from '../src/popup';

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(chrome, {
    windows: { WINDOW_ID_CURRENT: -2, getCurrent: async () => ({ id: 47 }) },
    sidePanel: { open: vi.fn().mockResolvedValue(undefined) },
  });
  mocks.isLoaded = true;
  mocks.workspace = {
    status: 'ready',
    snapshot: {
      userId: 'user-1',
      organizationLabel: 'Demo',
      brandId: 'brand-1',
      brands: [{ id: 'brand-1', label: 'Vincent' }],
    },
  };
});
describe('verified popup workspace', () => {
  it('opens the panel in the actual browser window before closing', async () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    try {
      render(<Popup />);
      const open = screen.getByRole('button', { name: 'Open Side Panel' });
      await waitFor(() => expect(open).toBeEnabled());
      fireEvent.click(open);
      await waitFor(() => expect(close).toHaveBeenCalled());
      expect(chrome.sidePanel.open).toHaveBeenCalledWith({ windowId: 47 });
    } finally {
      close.mockRestore();
    }
  });
  it('displays verified account and workspace with the side panel CTA', () => {
    render(<Popup />);
    expect(
      screen.getByText(metaLineText(/Demo · Vincent · user-1/)),
    ).toBeInTheDocument();
    expect(screen.getByText('Open Side Panel')).toBeInTheDocument();
  });
  it('lets the user switch brands and turn on outlier scores without opening the panel', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    useBrandStore.setState({
      activeBrandId: 'brand-1',
      brands: [
        { id: 'brand-1', label: 'Vincent', handle: 'vincent' },
        { id: 'brand-2', label: 'Second', handle: 'second' },
      ],
    });
    useSettingsStore
      .getState()
      .applyStoredSettings({ showOutlierScores: false });
    render(<Popup />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Switch brand, Vincent' }),
    );
    fireEvent.click(await screen.findByRole('option', { name: /Second/ }));
    expect(mocks.select).toHaveBeenCalledWith('brand-2');
    const toggle = screen.getByRole('switch', { name: 'Show outlier scores' });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();
    expect(chrome.storage.local.set).toHaveBeenCalledWith({
      'genfeed-settings': expect.objectContaining({ showOutlierScores: true }),
    });
  });
  it('replaces a crashed popup with a readable message that can retry', async () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const readyWorkspace = mocks.workspace;
    mocks.workspace = { status: 'ready', snapshot: null };
    render(<Popup />);

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Genfeed ran into a problem',
    );

    mocks.workspace = readyWorkspace;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Open Side Panel')).toBeInTheDocument();
    consoleError.mockRestore();
  });
  it('uses the canonical CDN logo', () => {
    render(<Popup />);
    expect(screen.getByAltText('Genfeed').getAttribute('src')).toContain(
      'cdn.genfeed.ai/assets/branding/logo.svg',
    );
  });
  it('shows loading before verified identity is available', () => {
    mocks.workspace = { status: 'loading' };
    render(<Popup />);
    expect(screen.getByLabelText('Loading')).toBeInTheDocument();
    expect(screen.queryByText('Open Side Panel')).not.toBeInTheDocument();
  });
  it('keeps the verified popup visible while the workspace is refreshing', () => {
    mocks.workspace = {
      status: 'refreshing',
      snapshot: {
        userId: 'user-1',
        organizationLabel: 'Demo',
        brandId: 'brand-1',
        brands: [{ id: 'brand-1', label: 'Vincent' }],
      },
    };
    render(<Popup />);
    expect(screen.getByText('Open Side Panel')).toBeInTheDocument();
    expect(screen.queryByText('Login Page')).not.toBeInTheDocument();
  });
  it('shows the actual blocked error with Retry and Open Genfeed', async () => {
    mocks.workspace = { status: 'blocked', error: 'HTTP 503. Retry.' };
    render(<Popup />);
    expect(screen.getByRole('alert')).toHaveTextContent('503');
    fireEvent.click(screen.getByText('Retry'));
    await waitFor(() =>
      expect(mocks.reload).toHaveBeenCalledWith({ forceRefresh: true }),
    );
  });
  it('signs out and clears the shared credential before verified reload', async () => {
    render(<Popup />);
    fireEvent.click(screen.getByText('Logout'));
    await waitFor(() => expect(mocks.clear).toHaveBeenCalled());
    expect(mocks.signOut).toHaveBeenCalled();
    expect(mocks.reload).toHaveBeenCalled();
  });
});
