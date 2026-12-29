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
  label: string;
}

/** An in-memory API that searches and pages the way the real lists do. */
const server = vi.hoisted(() => ({
  characters: [] as Row[],
  elements: [] as Row[],
  isElementsDown: false,
  /** Set to hold a save open until the test lets it finish. */
  pendingSave: undefined as Promise<void> | undefined,
}));

const navigation = vi.hoisted(() => ({
  listeners: new Set<() => void>(),
  search: '',
}));

function readPage(rows: Row[], page = 1, term = '') {
  const matches = rows.filter((row) =>
    `${row.label} ${row.handle}`.toLowerCase().includes(term.toLowerCase()),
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
  useIngredientsById: () => new Map(),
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
    getInstance: () => ({
      listCharactersPage: async (query: { page?: number; search?: string }) =>
        readPage(server.characters, query.page, query.search),
    }),
  },
}));

vi.mock('@services/content/library-elements.service', async (original) => ({
  ...(await original<object>()),
  LibraryElementsService: {
    getInstance: () => ({
      listPage: async (query: { page?: number; q?: string }) => {
        if (server.isElementsDown) {
          throw new Error('503');
        }
        return readPage(server.elements, query.page, query.q);
      },
      post: async (input: { handle: string; label: string }) => {
        await server.pendingSave;
        server.elements.unshift({
          ...element(input.label),
          handle: input.handle,
        });
      },
      removeElement: async (id: string) => {
        server.elements = server.elements.filter((row) => row.id !== id);
      },
    }),
  },
}));

function row(label: string) {
  const handle = label.toLowerCase();
  return { handle, id: handle, label, referenceIngredientIds: [] };
}

function element(label: string) {
  return { ...row(label), kind: 'LOCATION' };
}

function renderPage() {
  return render(<LibraryCharactersPage />, { wrapper: queryClientWrapper() });
}

function search(value: string) {
  fireEvent.change(screen.getByRole('textbox', { name: 'Search references' }), {
    target: { value },
  });
}

describe('Library References search and pages', () => {
  beforeEach(() => {
    navigation.search = '';
    server.characters = [row('Anna'), row('Bruno'), row('Clara')];
    server.elements = [element('Loft'), element('Garden'), element('Pier')];
    server.isElementsDown = false;
    server.pendingSave = undefined;
  });

  it('finds a character that sits on another page, from any page', async () => {
    navigation.search = 'page=2';
    renderPage();
    await screen.findByText('Clara');

    search('@ann');

    expect(await screen.findByText('Anna')).toBeInTheDocument();
    expect(screen.queryByText('Clara')).not.toBeInTheDocument();
    expect(screen.getByText('1 character')).toBeInTheDocument();
    expect(navigation.search).toBe('');
  });

  it('keeps the create action when a search matches no character', async () => {
    renderPage();
    await screen.findByText('Anna');

    search('nobody');

    await waitFor(() =>
      expect(screen.queryByText('Anna')).not.toBeInTheDocument(),
    );
    expect(
      screen.getAllByRole('button', { name: 'New character' }),
    ).toHaveLength(1);
  });

  it('says that nothing matches a search, not that the Library is empty', async () => {
    renderPage();
    await screen.findByText('Anna');

    search('nobody');

    expect(await screen.findByText('No characters match')).toBeInTheDocument();
    expect(await screen.findByText('No elements match')).toBeInTheDocument();
  });

  it('reaches every element and starts a new search on page 1', async () => {
    server.characters = [];
    renderPage();
    await screen.findByText('Loft');
    expect(screen.getByText('3 elements')).toBeInTheDocument();
    expect(screen.queryByText('Pier')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('link', { name: '2' }));
    expect(await screen.findByText('Pier')).toBeInTheDocument();
    expect(navigation.search).toBe('');

    search('loft');
    expect(await screen.findByText('Loft')).toBeInTheDocument();
    expect(await screen.findByText('1 element')).toBeInTheDocument();
  });

  it('steps back when the last row of the last page is removed', async () => {
    server.characters = [];
    renderPage();
    await screen.findByText('Loft');
    fireEvent.click(screen.getByRole('link', { name: '2' }));
    await screen.findByText('Pier');

    fireEvent.click(screen.getByRole('button', { name: 'Remove Pier' }));

    expect(await screen.findByText('Loft')).toBeInTheDocument();
    expect(screen.getByText('2 elements')).toBeInTheDocument();
  });

  it('offers a retry when the elements fail to load', async () => {
    server.isElementsDown = true;
    renderPage();

    expect(
      await screen.findByText('Could not load elements'),
    ).toBeInTheDocument();
    server.isElementsDown = false;
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));

    expect(await screen.findByText('Loft')).toBeInTheDocument();
    expect(
      screen.queryByText('Could not load elements'),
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
});
