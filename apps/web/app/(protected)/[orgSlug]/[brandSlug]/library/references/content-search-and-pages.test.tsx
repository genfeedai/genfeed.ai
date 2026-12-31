// @vitest-environment jsdom
'use client';

import { paginatedResponse } from '@app-tests/paginated-response';
import { queryClientWrapper } from '@app-tests/query-client.harness';
import { MemberRole } from '@genfeedai/contracts';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import LibraryCharactersPage from './content';

const PAGE_SIZE = 2;

interface Row {
  handle: string;
  id: string;
  kind: string;
  label: string;
}

/** An in-memory API that searches and pages the way the real lists do. */
const server = vi.hoisted(() => ({
  isListDown: false,
  /** Set to hold a save open until the test lets it finish. */
  pendingSave: undefined as Promise<void> | undefined,
  rows: [] as Row[],
  /** Status of the Library image an element is made from. */
  sourceStatus: 'VALIDATED',
  sources: [] as Array<string | undefined>,
}));

const navigation = vi.hoisted(() => ({
  listeners: new Set<() => void>(),
  search: '',
}));

function readPage(page = 1, term = '', kinds: readonly string[] = []) {
  const matches = server.rows.filter(
    (row) =>
      `${row.label} ${row.handle}`.toLowerCase().includes(term.toLowerCase()) &&
      (kinds.length === 0 || kinds.includes(row.kind)),
  );
  return paginatedResponse(
    matches.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    {
      totalDocs: matches.length,
      totalPages: Math.ceil(matches.length / PAGE_SIZE),
    },
  );
}

vi.mock('next/image', () => ({
  default: ({ alt }: { alt: string }) => <span>{alt}</span>,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useTranslations: (namespace: string) => translateFromCatalog(namespace),
  };
});

vi.mock('next/navigation', async () => {
  const { useSyncExternalStore } = await import('react');
  const navigate = (href: string) => {
    navigation.search = href.split('?')[1] ?? '';
    for (const listener of navigation.listeners) {
      listener();
    }
  };
  const router = { push: navigate, replace: navigate };
  return {
    useParams: () => ({ brandSlug: 'main', orgSlug: 'acme' }),
    usePathname: () => '/acme/main/library/references',
    useRouter: () => router,
    useSearchParams: () =>
      new URLSearchParams(
        useSyncExternalStore(
          (listener) => {
            navigation.listeners.add(listener);
            return () => navigation.listeners.delete(listener);
          },
          () => navigation.search,
        ),
      ),
  };
});

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: 'brand-1',
    brands: [{ id: 'brand-1', label: 'Personal brand' }],
    organizationId: 'org-1',
  }),
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useGalleryModal: () => ({ closeGallery: vi.fn(), openGallery: vi.fn() }),
    useUploadModal: () => ({ closeUpload: vi.fn(), openUpload: vi.fn() }),
  }),
);

vi.mock('@/hooks/media/use-ingredients-by-id', () => ({
  useIngredientsById: (ids: string[]) =>
    new Map(ids.map((id) => [id, { id, status: server.sourceStatus }])),
}));

vi.mock('@/hooks/auth/use-user-role/use-user-role', () => ({
  useUserRole: () => MemberRole.USER,
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => async () =>
    factory('test-token'),
}));

vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => ({
  useSocketManager: () => ({ subscribe: () => () => undefined }),
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), warn: vi.fn() },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: vi.fn(), success: vi.fn() }),
  },
}));

vi.mock('@services/content/personas.service', () => ({
  PersonasService: {
    getInstance: () => ({}),
  },
}));

vi.mock('@services/content/library-elements.service', async (original) => ({
  ...(await original<object>()),
  LibraryElementsService: {
    getInstance: () => ({
      listPage: async (query: {
        kind?: readonly string[];
        page?: number;
        q?: string;
      }) => {
        if (server.isListDown) {
          throw new Error('503');
        }
        return readPage(query.page, query.q, query.kind);
      },
      post: async (input: {
        handle: string;
        label: string;
        sourceIngredientId?: string;
      }) => {
        await server.pendingSave;
        server.sources.push(input.sourceIngredientId);
        server.rows.unshift({
          ...element(input.label),
          handle: input.handle,
        });
      },
      removeElement: async (id: string) => {
        server.rows = server.rows.filter((row) => row.id !== id);
      },
    }),
  },
}));

function row(label: string, kind: string) {
  const handle = label.toLowerCase();
  return { handle, id: handle, kind, label, referenceIngredientIds: [] };
}

function character(label: string) {
  return row(label, 'CHARACTER');
}

function element(label: string) {
  return row(label, 'LOCATION');
}

function renderPage() {
  return render(<LibraryCharactersPage />, { wrapper: queryClientWrapper() });
}

function fillElement(name: string, handle: string) {
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText('Name'), {
    target: { value: name },
  });
  fireEvent.change(within(dialog).getByLabelText('Handle'), {
    target: { value: handle },
  });
  return within(dialog).getByRole('button', { name: 'Create element' });
}

function search(value: string) {
  fireEvent.change(screen.getByRole('textbox', { name: 'Search references' }), {
    target: { value },
  });
}

describe('Library References search and pages', () => {
  beforeEach(() => {
    navigation.search = '';
    server.rows = [character('Anna'), element('Loft'), character('Clara')];
    server.isListDown = false;
    server.pendingSave = undefined;
    server.sourceStatus = 'VALIDATED';
    server.sources = [];
  });

  it('lists characters and elements in one table with one total', async () => {
    renderPage();

    const table = await screen.findByRole('table', { name: 'References' });
    expect(await within(table).findByText('Anna')).toBeInTheDocument();
    expect(within(table).getByText('Loft')).toBeInTheDocument();
    expect(within(table).getByText('Character')).toBeInTheDocument();
    expect(within(table).getByText('Location')).toBeInTheDocument();
    expect(screen.getAllByRole('table')).toHaveLength(1);
    expect(screen.getByText('3 references')).toBeInTheDocument();
  });

  it('finds a reference that sits on another page, from any page', async () => {
    navigation.search = 'page=2';
    renderPage();
    await screen.findByText('Clara');

    search('@ann');

    expect(await screen.findByText('Anna')).toBeInTheDocument();
    expect(screen.queryByText('Clara')).not.toBeInTheDocument();
    expect(screen.getByText('1 reference')).toBeInTheDocument();
    expect(navigation.search).toBe('');
  });

  it('narrows the table to a type and starts it on page 1', async () => {
    navigation.search = 'page=2';
    renderPage();
    await screen.findByText('Clara');

    fireEvent.keyDown(screen.getAllByRole('button', { name: /^Type/ })[0], {
      key: 'Enter',
    });
    fireEvent.keyDown(await screen.findByRole('menuitem', { name: /^Type/ }), {
      key: 'ArrowRight',
    });
    fireEvent.click(
      await screen.findByRole('menuitemcheckbox', { name: 'Location' }),
    );

    expect(await screen.findByText('@loft')).toBeInTheDocument();
    expect(screen.queryByText('Clara')).not.toBeInTheDocument();
    expect(navigation.search).toBe('');
  });

  it('says that nothing matches a search, not that the Library is empty', async () => {
    renderPage();
    await screen.findByText('Anna');

    search('nobody');

    expect(await screen.findByText('No references match')).toBeInTheDocument();
    expect(screen.queryByText('No references yet')).not.toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: 'New character' }),
    ).toHaveLength(1);
  });

  it('steps back when the last row of the last page is removed', async () => {
    server.rows = [character('Anna'), character('Clara'), element('Pier')];
    navigation.search = 'page=2';
    renderPage();
    await screen.findByText('Pier');

    fireEvent.keyDown(
      screen.getByRole('button', { name: 'More actions for Pier' }),
      { key: 'Enter' },
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove' }));

    expect(await screen.findByText('Anna')).toBeInTheDocument();
    expect(screen.getByText('2 references')).toBeInTheDocument();
    expect(navigation.search).toBe('');
  });

  it('offers a retry when the list fails to load', async () => {
    server.isListDown = true;
    renderPage();

    expect(
      await screen.findByText('Could not load references'),
    ).toBeInTheDocument();
    server.isListDown = false;
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));

    expect(await screen.findByText('Loft')).toBeInTheDocument();
    expect(
      screen.queryByText('Could not load references'),
    ).not.toBeInTheDocument();
  });

  it('keeps the dialog open until its save has finished', async () => {
    let finishSave: () => void = () => undefined;
    server.pendingSave = new Promise((resolve) => {
      finishSave = resolve;
    });
    renderPage();
    await screen.findByText('Loft');
    fireEvent.click(screen.getByRole('button', { name: 'New element' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name'), {
      target: { value: 'Attic' },
    });
    fireEvent.change(within(dialog).getByLabelText('Handle'), {
      target: { value: 'attic' },
    });
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Create element' }),
    );

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await act(async () => finishSave());
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    expect(await screen.findByText('Attic')).toBeInTheDocument();
  });

  it('makes an element from the image it was opened with', async () => {
    navigation.search = 'elementSource=room-1&page=2';
    renderPage();
    await screen.findByText('Clara');

    expect(screen.getByTestId('element-reference-1')).toHaveTextContent(
      'Cover',
    );
    fireEvent.click(fillElement('Green room', 'green-room'));

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    expect(server.sources).toEqual(['room-1']);
    expect(navigation.search).toBe('page=2');
  });

  it('refuses an image that is not validated and says why', async () => {
    server.sourceStatus = 'GENERATED';
    navigation.search = 'elementSource=room-1';
    renderPage();
    await screen.findByText('Anna');

    expect(screen.getByText(/Validate this image first/)).toBeInTheDocument();
    expect(fillElement('Green room', 'green-room')).toBeDisabled();
  });

  it('keeps the dialog of a newer image open when an older save finishes', async () => {
    let finishSave: () => void = () => undefined;
    server.pendingSave = new Promise((resolve) => {
      finishSave = resolve;
    });
    navigation.search = 'elementSource=room-1';
    renderPage();
    await screen.findByText('Anna');
    fireEvent.click(fillElement('Green room', 'green-room'));

    act(() => {
      navigation.search = 'elementSource=room-2';
      for (const listener of navigation.listeners) {
        listener();
      }
    });
    await act(async () => finishSave());

    expect(await screen.findByText('Green room')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(navigation.search).toBe('elementSource=room-2');
  });
});
