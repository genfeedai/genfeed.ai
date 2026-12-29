import {
  confirmDialog,
  createAdminListWorld,
  renderAdminList,
  rowOf,
  visibleLabels,
} from '@app-tests/admin-list.harness';
import { selectFilterOption } from '@app-tests/filter-menu.helpers';
import { ModalEnum, PageScope } from '@genfeedai/contracts';
import { ITEMS_PER_PAGE } from '@genfeedai/contracts/constants';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import FoldersList from './folders-list';

let world: ReturnType<typeof createAdminListWorld>;
const page = vi.hoisted(() => ({ openModals: [] as string[] }));

vi.mock('next-intl', async () => ({
  useTranslations: (await import('@app-tests/next-intl.stub'))
    .translateFromCatalog,
}));
vi.mock('next/navigation', () => import('@app-tests/url-navigation.fake'));
vi.mock('@genfeedai/hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ isSignedIn: true }),
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => async () =>
    factory('token'),
}));
vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useConfirmModal: () => ({
      openConfirm: (dialog: (typeof world)['confirm']) => {
        world.confirm = dialog;
      },
    }),
  }),
);
vi.mock('@helpers/ui/modal/modal.helper', () => ({
  openModal: (id: string) => {
    page.openModals.push(id);
  },
}));
vi.mock('@services/content/folders.service', () => ({
  FoldersService: { getInstance: () => world.service },
}));
vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn() },
}));
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => world.log.notificationsService,
  },
}));
// These two load data of their own and have their own specs.
vi.mock('@/components/content/admin-filters/AdminOrgBrandFilter', () => ({
  default: () => [],
}));
vi.mock('@/components/lazy/modal/LazyModal', () => ({
  LazyModalFolder: ({ onConfirm }: { onConfirm: () => void }) => (
    <button type="button" onClick={onConfirm}>
      Save new folder
    </button>
  ),
}));

const ADDRESS = '/admin/content/folders';
const LABELS = ['Archive', 'Briefs', 'Launch'];
const folder = (label: string, overrides: object = {}) => ({
  brand: { id: 'brand-1', label: 'Primary Brand' },
  id: label.toLowerCase(),
  isActive: true,
  label,
  organization: { id: 'org-1', label: 'Acme' },
  ...overrides,
});
const stored = (id: string) => world.server.rows.find((row) => row.id === id);

async function openFolders({
  address = ADDRESS,
  scope = PageScope.BRAND,
}: {
  address?: string;
  scope?: PageScope;
} = {}) {
  renderAdminList(<FoldersList scope={scope} />, address);
  await screen.findByText('Launch');
}

describe('FoldersList', () => {
  beforeEach(() => {
    page.openModals = [];
    world = createAdminListWorld();
    world.server.rows = [
      folder('Launch', { description: 'Launch assets' }),
      folder('Briefs'),
      folder('Archive', { isActive: false }),
    ];
  });

  it('lists the folders by name with their brand and state', async () => {
    await openFolders();

    expect(visibleLabels(LABELS)).toEqual(['Archive', 'Briefs', 'Launch']);
    const launch = within(rowOf('Launch'));
    expect(launch.getByText('Launch assets')).toBeVisible();
    expect(launch.getByText('Primary Brand')).toBeVisible();
    expect(launch.getByRole('switch')).toBeChecked();
    expect(within(rowOf('Archive')).getByRole('switch')).not.toBeChecked();
    expect(screen.getByText('3 folders')).toBeVisible();
  });

  it('shows an admin only the organization and brand in the address', async () => {
    world.server.rows.push(
      folder('Other brand', { brand: { id: 'brand-2' } }),
      folder('Other organization', { organization: { id: 'org-2' } }),
    );

    await openFolders({
      address: `${ADDRESS}?organization=org-1&brand=brand-1`,
      scope: PageScope.SUPERADMIN,
    });

    expect(screen.queryByText('Other brand')).toBeNull();
    expect(screen.queryByText('Other organization')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Folder' })).toBeNull();
  });

  it('counts every folder and shows the page in the address', async () => {
    world.server.rows = [
      ...Array.from({ length: ITEMS_PER_PAGE }, (_, index) =>
        folder(`A folder ${index}`),
      ),
      folder('Launch'),
    ];

    await openFolders({ address: `${ADDRESS}?page=2` });

    expect(screen.queryByText('A folder 0')).toBeNull();
    expect(screen.getByText(`${ITEMS_PER_PAGE + 1} folders`)).toBeVisible();
  });

  it('narrows the list to a search', async () => {
    const user = userEvent.setup();
    await openFolders();

    await user.type(screen.getByRole('textbox'), 'Brief{Enter}');

    await waitFor(() => expect(visibleLabels(LABELS)).toEqual(['Briefs']));
  });

  it('orders by the Filters menu until a column header is clicked', async () => {
    const user = userEvent.setup();
    await openFolders();

    await selectFilterOption(user, 'Sort', /^Label \(Z-A\)/);
    await waitFor(() =>
      expect(visibleLabels(LABELS)).toEqual(['Launch', 'Briefs', 'Archive']),
    );

    await user.keyboard('{Escape}{Escape}');
    await user.click(screen.getByRole('button', { name: /^Label/ }));
    await waitFor(() =>
      expect(visibleLabels(LABELS)).toEqual(['Archive', 'Briefs', 'Launch']),
    );
    expect(window.location.search).toBe('?sort=label');
  });

  it('adds a folder and shows it after a refresh', async () => {
    const user = userEvent.setup();
    await openFolders();

    await user.click(screen.getByRole('button', { name: 'Folder' }));
    expect(page.openModals).toEqual([ModalEnum.FOLDER]);

    world.server.rows.push(folder('Created'));
    await user.click(screen.getByRole('button', { name: 'Save new folder' }));
    expect(await screen.findByText('Created')).toBeVisible();

    world.server.rows.push(folder('Added elsewhere'));
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText('Added elsewhere')).toBeVisible();
  });

  it('switches a folder on, and leaves it alone when that fails', async () => {
    const user = userEvent.setup();
    await openFolders();
    const toggle = () => within(rowOf('Archive')).getByRole('switch');

    await user.click(toggle());
    await waitFor(() => expect(toggle()).toBeChecked());
    expect(stored('archive')?.isActive).toBe(true);

    world.server.refuse = async () => new Error('down');
    await user.click(toggle());
    await waitFor(() =>
      expect(world.log.messages).toEqual([
        ['error', 'Failed to update folder status'],
      ]),
    );
    expect(toggle()).toBeChecked();
  });

  it('deletes the chosen folder once confirmed', async () => {
    const user = userEvent.setup();
    await openFolders();

    await user.click(
      within(rowOf('Briefs')).getByRole('button', { name: 'Delete' }),
    );
    expect(world.confirm).toMatchObject({
      confirmLabel: 'Delete',
      label: 'Delete Folder',
      message: expect.stringContaining('Briefs'),
    });
    expect(stored('briefs')).toBeDefined();

    world.server.refuse = async () => new Error('down');
    await confirmDialog(world);
    expect(world.log.messages).toEqual([['error', 'Failed to delete folder']]);
    expect(screen.getByText('Briefs')).toBeVisible();

    world.server.refuse = async () => null;
    await confirmDialog(world);
    await waitFor(() => expect(screen.queryByText('Briefs')).toBeNull());
    expect(visibleLabels(LABELS)).toEqual(['Archive', 'Launch']);
    expect(world.log.messages.at(-1)).toEqual(['success', 'Folder deleted']);
  });

  it('renames a folder in the sidebar', async () => {
    const user = userEvent.setup();
    await openFolders();

    await user.click(screen.getByText('Launch'));
    const record = within(screen.getByTestId('record'));
    await user.click(record.getByRole('button', { name: 'Label' }));
    const input = record.getByRole('textbox', { name: 'Label' });
    await user.clear(input);
    await user.type(input, 'Relaunch{Enter}');

    await waitFor(() => expect(rowOf('Relaunch')).toBeVisible());
    expect(stored('launch')).toMatchObject({
      description: 'Launch assets',
      label: 'Relaunch',
    });
  });

  it('says so when there are no folders, or they cannot be loaded', async () => {
    world.server.rows = [];
    renderAdminList(<FoldersList scope={PageScope.BRAND} />, ADDRESS);
    expect(await screen.findByText('No folders found')).toBeVisible();
    expect(screen.getByText('0 folders')).toBeVisible();
    expect(world.log.messages).toEqual([]);

    world.server.refuse = async () => new Error('down');
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() =>
      expect(world.log.messages).toEqual([['error', 'Failed to load folders']]),
    );
  });
});
