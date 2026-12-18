import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminFlagsPage from './admin-flags-page';

const mocks = vi.hoisted(() => ({
  error: vi.fn(),
  access: 'all',
  getReport: vi.fn(),
  getSettings: vi.fn(),
  setAccess: vi.fn(),
  success: vi.fn(),
  search: '',
  setSearch: vi.fn(),
  updateSettings: vi.fn(),
}));

const notifyPlatformFlagsChanged = vi.hoisted(() => vi.fn());

vi.mock('@/lib/platform-flags/platform-flags-sync', () => ({
  notifyPlatformFlagsChanged,
}));

const getPlatformSettingsService = vi.hoisted(() =>
  vi.fn(async () => ({
    getReport: mocks.getReport,
    getSettings: mocks.getSettings,
    updateSettings: mocks.updateSettings,
  })),
);

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => getPlatformSettingsService,
}));

vi.mock('./use-admin-flag-access-param', () => ({
  useAdminFlagAccessParam: () => ({
    access: mocks.access,
    setAccess: mocks.setAccess,
  }),
}));

vi.mock('@/components/content/admin-filters/useAdminSearchParam', () => ({
  useAdminSearchParam: () => ({
    search: mocks.search,
    setSearch: mocks.setSearch,
  }),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );
  const translations = new Map<
    string,
    ReturnType<typeof translateFromCatalog>
  >();
  return {
    useTranslations: (namespace: string) => {
      if (!translations.has(namespace))
        translations.set(namespace, translateFromCatalog(namespace));
      return translations.get(namespace);
    },
  };
});

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

const notificationsServiceInstance = vi.hoisted(() => ({
  error: mocks.error,
  success: mocks.success,
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: { getInstance: () => notificationsServiceInstance },
}));

vi.mock('@ui/layout/container/Container', () => ({
  default: ({ children, label }: { children: ReactNode; label: string }) => (
    <section aria-label={label}>{children}</section>
  ),
}));

vi.mock('@ui/primitives/alert', () => ({
  Alert: ({ children }: { children: ReactNode }) => (
    <div role="alert">{children}</div>
  ),
  AlertDescription: ({ children }: { children: ReactNode }) => (
    <p>{children}</p>
  ),
  AlertTitle: ({ children }: { children: ReactNode }) => <p>{children}</p>,
}));

const REPORT = {
  organizations: [
    {
      id: 'org-1',
      isReleasePreviewEnabled: true,
      label: 'Preview Org',
      releasedItemIds: [],
    },
    {
      id: 'org-2',
      isReleasePreviewEnabled: false,
      label: 'Opened Org',
      releasedItemIds: ['turbo'],
    },
  ],
  pagination: { limit: 100, page: 1, pages: 1, total: 42 },
};

/** The Off, Preview, Released control of one flag. */
function accessOf(name: string) {
  return screen.getByRole('radiogroup', { name });
}

describe('AdminFlagsPage (#5468)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.search = '';
    mocks.access = 'all';
    mocks.getReport.mockResolvedValue(REPORT);
    mocks.getSettings.mockResolvedValue({ flags: { analytics: false } });
    mocks.updateSettings.mockResolvedValue({
      flags: { analytics: false, studio: false },
    });
  });

  it('lists every module with one Off, Preview or Released choice', async () => {
    mocks.getSettings.mockResolvedValue({
      flags: { analytics: false, release_turbo: true },
    });
    render(<AdminFlagsPage />, { wrapper: queryClientWrapper() });

    await screen.findByRole('radiogroup', { name: 'Analytics' });
    expect(
      within(accessOf('Analytics')).getByRole('radio', { name: 'Off' }),
    ).toBeChecked();
    expect(
      within(accessOf('Turbo')).getByRole('radio', { name: 'Released' }),
    ).toBeChecked();
    expect(
      within(accessOf('Motion')).getByRole('radio', { name: 'Preview' }),
    ).toBeChecked();
    expect(
      within(accessOf('Studio')).getByRole('radio', { name: 'Released' }),
    ).toBeChecked();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('keeps a release item with no module on its own row, Preview until released', async () => {
    render(<AdminFlagsPage />, { wrapper: queryClientWrapper() });

    await screen.findByRole('radiogroup', { name: 'Campaigns' });
    expect(
      within(accessOf('Campaigns')).getByRole('radio', { name: 'Preview' }),
    ).toBeChecked();
    expect(
      within(accessOf('Campaigns')).getByRole('radio', { name: 'Off' }),
    ).toHaveAttribute('aria-disabled', 'true');
  });

  it('disables the choices a flag cannot take', async () => {
    render(<AdminFlagsPage />, { wrapper: queryClientWrapper() });

    await screen.findByRole('radiogroup', { name: 'Studio' });
    expect(
      within(accessOf('Studio')).getByRole('radio', { name: 'Preview' }),
    ).toHaveAttribute('aria-disabled', 'true');
    expect(
      within(accessOf('Turbo')).getByRole('radio', { name: 'Preview' }),
    ).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('narrows the rows to the flags that match the search', async () => {
    mocks.search = 'analytics';
    render(<AdminFlagsPage />, { wrapper: queryClientWrapper() });

    expect(
      await screen.findByRole('radiogroup', { name: 'Analytics' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('radiogroup', { name: 'Studio' }),
    ).not.toBeInTheDocument();
  });

  it('narrows the rows to one access level from the filter', async () => {
    mocks.access = 'off';
    render(<AdminFlagsPage />, { wrapper: queryClientWrapper() });

    expect(
      await screen.findByRole('radiogroup', { name: 'Analytics' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('radiogroup', { name: 'Studio' }),
    ).not.toBeInTheDocument();
  });

  it('says so when no flag matches the search', async () => {
    mocks.search = 'no such flag';
    render(<AdminFlagsPage />, { wrapper: queryClientWrapper() });

    expect(
      await screen.findByText('No flags match your search'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
  });

  it('names the switched-off flag that keeps a nested row off', async () => {
    mocks.getSettings.mockResolvedValue({ flags: { turbo: false } });
    render(<AdminFlagsPage />, { wrapper: queryClientWrapper() });

    await screen.findByRole('radiogroup', { name: 'Turbo ideas' });
    expect(
      within(accessOf('Turbo ideas')).getByRole('radio', { name: 'Off' }),
    ).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText(/Off while Turbo is off\./)).toBeInTheDocument();
    expect(
      within(accessOf('Motion')).getByRole('radio', { name: 'Off' }),
    ).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('releases a module by turning it on and releasing it in one save', async () => {
    const user = userEvent.setup();
    render(<AdminFlagsPage />, { wrapper: queryClientWrapper() });

    await screen.findByRole('radiogroup', { name: 'Turbo' });
    await user.click(
      within(accessOf('Turbo')).getByRole('radio', { name: 'Released' }),
    );

    await waitFor(() =>
      expect(mocks.updateSettings).toHaveBeenCalledWith({
        flags: { release_turbo: true, turbo: true },
      }),
    );
    expect(mocks.success).not.toHaveBeenCalled();
    expect(notifyPlatformFlagsChanged).toHaveBeenCalledTimes(1);
  });

  it('switches a module off without touching its release', async () => {
    const user = userEvent.setup();
    render(<AdminFlagsPage />, { wrapper: queryClientWrapper() });

    await screen.findByRole('radiogroup', { name: 'Studio' });
    await user.click(
      within(accessOf('Studio')).getByRole('radio', { name: 'Off' }),
    );

    await waitFor(() =>
      expect(mocks.updateSettings).toHaveBeenCalledWith({
        flags: { studio: false },
      }),
    );
  });

  it('locks every choice while one save is in flight', async () => {
    const user = userEvent.setup();
    let finishSave: (value: { flags: Record<string, boolean> }) => void = () =>
      undefined;
    mocks.updateSettings.mockReturnValue(
      new Promise((resolve) => {
        finishSave = resolve;
      }),
    );
    render(<AdminFlagsPage />, { wrapper: queryClientWrapper() });

    await screen.findByRole('radiogroup', { name: 'Studio' });
    await user.click(
      within(accessOf('Studio')).getByRole('radio', { name: 'Off' }),
    );

    await waitFor(() =>
      expect(
        within(accessOf('Agent')).getByRole('radio', { name: 'Off' }),
      ).toHaveAttribute('aria-disabled', 'true'),
    );

    finishSave({ flags: { studio: false } });

    await waitFor(() =>
      expect(
        within(accessOf('Agent')).getByRole('radio', { name: 'Off' }),
      ).not.toHaveAttribute('aria-disabled', 'true'),
    );
  });

  it('reverts the choice when the save fails', async () => {
    const user = userEvent.setup();
    mocks.updateSettings.mockRejectedValue(new Error('boom'));
    render(<AdminFlagsPage />, { wrapper: queryClientWrapper() });

    await screen.findByRole('radiogroup', { name: 'Studio' });
    await user.click(
      within(accessOf('Studio')).getByRole('radio', { name: 'Off' }),
    );

    await waitFor(() => expect(mocks.error).toHaveBeenCalled());
    expect(notifyPlatformFlagsChanged).not.toHaveBeenCalled();
    expect(
      within(accessOf('Studio')).getByRole('radio', { name: 'Released' }),
    ).toBeChecked();
  });

  it('shows the load failure instead of default choices', async () => {
    mocks.getSettings.mockRejectedValue(new Error('boom'));
    render(<AdminFlagsPage />, { wrapper: queryClientWrapper() });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Flags could not be loaded',
    );
    expect(screen.queryAllByRole('radiogroup')).toHaveLength(0);
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it('shows every module released and every release item in preview before an operator changed any', async () => {
    mocks.getSettings.mockResolvedValue({ flags: {} });
    render(<AdminFlagsPage />, { wrapper: queryClientWrapper() });

    await screen.findByRole('radiogroup', { name: 'Library canvas' });
    expect(
      within(accessOf('Library canvas')).getByRole('radio', {
        name: 'Released',
      }),
    ).toBeChecked();
    expect(
      within(accessOf('Agent')).getByRole('radio', { name: 'Released' }),
    ).toBeChecked();
    expect(
      within(accessOf('Motion')).getByRole('radio', { name: 'Preview' }),
    ).toBeChecked();
  });

  it('lists who sees each flag: every org when released, the preview orgs before', async () => {
    const user = userEvent.setup();
    mocks.getSettings.mockResolvedValue({ flags: {} });
    render(<AdminFlagsPage />, { wrapper: queryClientWrapper() });

    await screen.findByRole('radiogroup', { name: 'Studio' });
    expect(
      await screen.findByRole('button', { name: 'Studio: Every org · 42' }),
    ).toBeInTheDocument();

    await user.click(
      await screen.findByRole('button', { name: 'Turbo: 2 orgs' }),
    );
    expect(await screen.findByText('Preview Org')).toBeInTheDocument();
    expect(screen.getByText('Release preview')).toBeInTheDocument();
    expect(screen.getByText('Opened Org')).toBeInTheDocument();
    expect(screen.getByText('Opened for this org')).toBeInTheDocument();
    expect(
      screen.getAllByRole('link', { name: 'Manage Organizations' })[0],
    ).toHaveAttribute('href', '/admin/customers/organizations');
  });

  it('says no one sees a flag that is off, and still works when the organizations do not load', async () => {
    mocks.getReport.mockRejectedValue(new Error('no report'));
    render(<AdminFlagsPage />, { wrapper: queryClientWrapper() });

    await screen.findByRole('radiogroup', { name: 'Analytics' });
    expect(screen.getAllByText('No one').length).toBeGreaterThan(0);
    expect(screen.getAllByText('-').length).toBeGreaterThan(0);
    expect(
      within(accessOf('Studio')).getByRole('radio', { name: 'Off' }),
    ).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('paints the stored choices at once when coming back to the page', async () => {
    const client = createTestQueryClient();
    const firstVisit = render(<AdminFlagsPage />, {
      wrapper: queryClientWrapper(client),
    });
    await screen.findByRole('radiogroup', { name: 'Analytics' });
    firstVisit.unmount();

    mocks.getSettings.mockReturnValue(new Promise(() => {}));
    render(<AdminFlagsPage />, { wrapper: queryClientWrapper(client) });

    expect(
      within(accessOf('Analytics')).getByRole('radio', { name: 'Off' }),
    ).toBeChecked();
  });
});
