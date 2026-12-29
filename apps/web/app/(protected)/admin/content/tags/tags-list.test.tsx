import {
  confirmDialog,
  createAdminListWorld,
  renderAdminList,
  rowOf,
  visibleLabels,
} from '@app-tests/admin-list.harness';
import { PageScope } from '@genfeedai/contracts';
import { ITEMS_PER_PAGE } from '@genfeedai/contracts/constants';
import type { IFiltersState } from '@genfeedai/contracts/interfaces/utils/filters.interface';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TagsList from './tags-list';

let world: ReturnType<typeof createAdminListWorld>;

vi.mock('next-intl', async () => ({
  useTranslations: (await import('@app-tests/next-intl.stub'))
    .translateFromCatalog,
}));
vi.mock('next/navigation', () => import('@app-tests/url-navigation.fake'));
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brandId: 'brand-1', organizationId: 'org-1' }),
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
vi.mock('@services/content/tags.service', () => ({
  TagsService: { getInstance: () => world.service },
}));
vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn() },
}));
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => world.log.notificationsService,
  },
}));
vi.mock('@/components/lazy/modal/LazyModal', () => ({
  LazyModalTag: ({ onConfirm }: { onConfirm: () => void }) => (
    <button type="button" onClick={onConfirm}>
      Save new tag
    </button>
  ),
}));

const ADDRESS = '/admin/content/tags/all';
const LABELS = ['Alpha', 'Beta', 'Gamma'];
const ACME = { id: 'org-1', label: 'Acme' };
const tag = (label: string, overrides: object = {}) => ({
  brand: { id: 'brand-1' },
  category: 'credential',
  id: label.toLowerCase(),
  isActive: true,
  key: `${label.toLowerCase()}_key`,
  label,
  organization: null,
  user: null,
  ...overrides,
});
const stored = (id: string) => world.server.rows.find((row) => row.id === id);
const toolbar = (overrides: Partial<IFiltersState> = {}): IFiltersState => ({
  format: '',
  model: '',
  provider: '',
  search: '',
  sort: 'label',
  status: '',
  type: '',
  ...overrides,
});
const allTags = (filters?: IFiltersState) => (
  <TagsList
    externalFilters={filters}
    filter="all"
    scope={PageScope.SUPERADMIN}
  />
);

describe('TagsList', () => {
  beforeEach(() => {
    world = createAdminListWorld();
    world.server.rows = [
      tag('Alpha', { createdAt: '2026-01-01', key: 'z_key' }),
      tag('Beta', { createdAt: '2026-01-03', organization: ACME }),
      tag('Gamma', {
        createdAt: '2026-01-02',
        isActive: false,
        user: { email: 'member@example.test' },
      }),
    ];
  });

  it('shows an admin every tag, newest first, with its owner', async () => {
    renderAdminList(allTags(), ADDRESS);
    await screen.findByText('Alpha');

    expect(visibleLabels(LABELS)).toEqual(['Beta', 'Gamma', 'Alpha']);
    expect(within(rowOf('Beta')).getByText('Acme')).toBeVisible();
    expect(
      within(rowOf('Gamma')).getByText('member@example.test'),
    ).toBeVisible();
    expect(within(rowOf('Gamma')).getByRole('switch')).not.toBeChecked();
    expect(screen.getByText('3 tags')).toBeVisible();
  });

  it('shows an admin only the organization and brand in the address', async () => {
    world.server.rows.push(
      tag('Other brand', { brand: { id: 'brand-2' }, organization: ACME }),
    );

    renderAdminList(
      allTags(),
      `${ADDRESS}?organization=org-1&brand=brand-1&page=1`,
    );
    await screen.findByText('Beta');

    expect(visibleLabels([...LABELS, 'Other brand'])).toEqual(['Beta']);
  });

  it.each([
    ['default', 'Alpha'],
    ['organization', 'Beta'],
    ['account', 'Gamma'],
  ] as const)('shows only the %s tags on that tab', async (filter, label) => {
    renderAdminList(
      <TagsList filter={filter} scope={PageScope.SUPERADMIN} />,
      ADDRESS,
    );
    await screen.findByText(label);

    expect(visibleLabels(LABELS)).toEqual([label]);
  });

  it('starts over at the first page when the search changes', async () => {
    world.server.rows = [
      ...Array.from({ length: ITEMS_PER_PAGE }, (_, index) =>
        tag(`A tag ${index}`),
      ),
      tag('Beta'),
    ];
    const address = `${ADDRESS}?page=2`;
    const { showPage } = renderAdminList(allTags(toolbar()), address);
    await screen.findByText('Beta');
    expect(screen.queryByText('A tag 0')).toBeNull();
    expect(screen.getByText(`${ITEMS_PER_PAGE + 1} tags`)).toBeVisible();
    expect(window.location.search).toBe('?page=2');

    showPage(allTags(toolbar({ search: 'A tag 0' })));

    expect(await screen.findByText('A tag 0')).toBeVisible();
    expect(screen.queryByText('Beta')).toBeNull();
    expect(window.location.search).toBe('');
  });

  it.each([
    ['the toolbar', '', 'label: -1', ['Gamma', 'Beta', 'Alpha']],
    ['a bare toolbar field', '', 'label', ['Alpha', 'Beta', 'Gamma']],
    [
      'a column header over the toolbar',
      '?sort=key',
      'label: -1',
      ['Beta', 'Gamma', 'Alpha'],
    ],
    [
      'a reversed column header',
      '?sort=-key',
      'label: 1',
      ['Alpha', 'Gamma', 'Beta'],
    ],
  ])('orders by %s', async (_name, search, sort, order) => {
    renderAdminList(allTags(toolbar({ sort })), `${ADDRESS}${search}`);
    await screen.findByText('Alpha');

    expect(visibleLabels(LABELS)).toEqual(order);
  });

  it('shows an organization its own matching tags', async () => {
    world.server.rows = [
      tag('Alpha launch', { organization: ACME }),
      tag('Beta launch', { category: 'post', organization: ACME }),
      tag('Gamma', { organization: ACME }),
      tag('Delta launch', { organization: { id: 'org-2', label: 'Other' } }),
    ];

    renderAdminList(
      <TagsList
        externalFilters={toolbar({ search: 'launch', type: 'credential' })}
        filter="organization"
        scope={PageScope.ORGANIZATION}
      />,
      ADDRESS,
    );
    await screen.findByText('Alpha launch');

    expect(
      visibleLabels(['Alpha launch', 'Beta launch', 'Gamma', 'Delta launch']),
    ).toEqual(['Alpha launch']);
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  });

  it('keeps what a refresh brought in while a switch was saving', async () => {
    const user = userEvent.setup();
    renderAdminList(allTags(), ADDRESS);
    await screen.findByText('Alpha');
    let finishSave: (value: null) => void = () => undefined;
    world.server.refuse = (operation) =>
      operation === 'patch'
        ? new Promise((resolve) => {
            finishSave = resolve;
          })
        : Promise.resolve(null);

    await user.click(within(rowOf('Alpha')).getByRole('switch'));
    world.server.rows.push(tag('Delta'));
    await user.click(screen.getByRole('button', { name: 'Save new tag' }));
    await screen.findByText('Delta');
    expect(within(rowOf('Alpha')).getByRole('switch')).toBeChecked();
    await act(async () => finishSave(null));

    await waitFor(() =>
      expect(within(rowOf('Alpha')).getByRole('switch')).not.toBeChecked(),
    );
    expect(within(rowOf('Delta')).getByRole('switch')).toBeChecked();
    expect(stored('alpha')?.isActive).toBe(false);
    expect(world.log.messages).toEqual([['success', 'Tag deactivated']]);
  });

  it('edits one field of a tag in the sidebar', async () => {
    const user = userEvent.setup();
    renderAdminList(allTags(), ADDRESS);
    await user.click(await screen.findByText('Alpha'));

    const record = within(screen.getByTestId('record'));
    await user.click(record.getByRole('button', { name: 'Description' }));
    await user.type(
      record.getByRole('textbox', { name: 'Description' }),
      'Used for launches{Control>}{Enter}{/Control}',
    );

    await waitFor(() =>
      expect(
        within(rowOf('Alpha')).getByText('Used for launches'),
      ).toBeVisible(),
    );
    expect(stored('alpha')).toEqual({
      ...tag('Alpha', { createdAt: '2026-01-01', key: 'z_key' }),
      description: 'Used for launches',
    });
  });

  it.each([
    ['its own', ACME, true],
    ['a shared', null, false],
    ["another organization's", { id: 'org-2', label: 'Other' }, false],
  ])(
    'lets an organization edit %s tag',
    async (_name, organization, isEditable) => {
      const user = userEvent.setup();
      // The API also answers with tags the organization does not own.
      world.server.rows = [tag('Alpha', { organization })];
      const { findAllPage } = world.service;
      world.service.findAllPage = ({ organization: _any, ...query }) =>
        findAllPage(query);
      renderAdminList(
        <TagsList filter="all" scope={PageScope.ORGANIZATION} />,
        ADDRESS,
      );
      await user.click(await screen.findByText('Alpha'));

      const record = within(screen.getByTestId('record'));
      expect(record.queryByRole('button', { name: 'Label' }) !== null).toBe(
        isEditable,
      );
    },
  );

  it('deletes the chosen tag once confirmed', async () => {
    const user = userEvent.setup();
    renderAdminList(allTags(), ADDRESS);
    await screen.findByText('Beta');

    await user.click(
      within(rowOf('Beta')).getByRole('button', { name: 'Delete' }),
    );
    expect(world.confirm).toMatchObject({
      confirmLabel: 'Delete',
      label: 'Delete Tag',
      message: expect.stringContaining('Beta'),
    });

    world.server.refuse = async () => new Error('down');
    await confirmDialog(world);
    expect(world.log.messages).toEqual([['error', 'Failed to delete tag']]);
    expect(stored('beta')).toBeDefined();

    world.server.refuse = async () => null;
    await confirmDialog(world);
    await waitFor(() => expect(screen.queryByText('Beta')).toBeNull());
    expect(visibleLabels(LABELS)).toEqual(['Gamma', 'Alpha']);
    expect(world.log.messages.at(-1)).toEqual([
      'success',
      'Tag deleted successfully',
    ]);
  });

  it('says so when a switch or the list itself fails', async () => {
    const user = userEvent.setup();
    renderAdminList(allTags(), ADDRESS);
    await screen.findByText('Alpha');
    world.server.refuse = async () => new Error('down');

    await user.click(within(rowOf('Alpha')).getByRole('switch'));
    await waitFor(() =>
      expect(world.log.messages).toEqual([
        ['error', 'Failed to update tag status'],
      ]),
    );
    expect(within(rowOf('Alpha')).getByRole('switch')).toBeChecked();

    await user.click(screen.getByRole('button', { name: 'Save new tag' }));
    await waitFor(() =>
      expect(world.log.messages.at(-1)).toEqual([
        'error',
        'Failed to load tags',
      ]),
    );
  });
});
