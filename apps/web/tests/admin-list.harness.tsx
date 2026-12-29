import { createMessageLog } from '@app-tests/message-log.fake';
import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@genfeedai/contexts/ui/context-sidebar-context';
import type { IQueryParams } from '@genfeedai/contracts/interfaces';
import { act, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

interface AdminRecord {
  brand?: { id: string } | null;
  category?: string;
  id: string;
  isActive?: boolean;
  label: string;
  organization?: { id: string } | null;
}

interface ConfirmDialog {
  confirmLabel?: string;
  label?: string;
  message?: string;
  onConfirm: () => void | Promise<void>;
}

/**
 * An admin list API in memory: it filters, orders and pages its rows the way
 * the real one does, so a spec reads the rows a request brings back.
 */
export function createFakeRecordsApi() {
  const server = {
    /** Resolve to an error to have the API refuse an operation. */
    refuse: async (_operation: string): Promise<unknown> => null,
    rows: [] as AdminRecord[],
  };
  const perform = async (operation: string) => {
    const refusal = await server.refuse(operation);
    if (refusal) throw refusal;
  };
  const service = {
    delete: async (id: string) => {
      await perform('delete');
      server.rows = server.rows.filter((row) => row.id !== id);
    },
    findAllPage: async (query: IQueryParams) => {
      await perform('list');
      const [key = 'id', direction = '1'] = String(query.sort ?? '').split(
        ': ',
      );
      const text = (row: AdminRecord) =>
        String((row as unknown as Record<string, unknown>)[key] ?? '');
      const matches = server.rows
        .filter(
          (row) =>
            (!query.organization ||
              row.organization?.id === query.organization) &&
            (!query.brand || row.brand?.id === query.brand) &&
            (!query.category || row.category === query.category) &&
            (!query.search || row.label.includes(String(query.search))),
        )
        .sort((a, b) => text(a).localeCompare(text(b)) * Number(direction));
      const page = Number(query.page ?? 1);
      const size = Number(query.limit);
      return {
        hasNext: page * size < matches.length,
        hasPrevious: page > 1,
        items: matches
          .slice((page - 1) * size, page * size)
          .map((row) => ({ ...row })),
        page,
        pageSize: size,
        total: matches.length,
        totalPages: Math.max(1, Math.ceil(matches.length / size)),
      };
    },
    patch: async (id: string, changes: object) => {
      await perform('patch');
      server.rows = server.rows.map((row) =>
        row.id === id ? { ...row, ...changes } : row,
      );
    },
  };
  return { server, service };
}

/** What the page shows outside itself: messages and the confirm dialog. */
export function createAdminListWorld() {
  return {
    ...createFakeRecordsApi(),
    confirm: null as ConfirmDialog | null,
    log: createMessageLog(),
  };
}

/** Renders a list page beside the sidebar that shows its open record. */
export function renderAdminList(page: ReactNode, address: string) {
  window.history.replaceState(null, '', address);
  const layout = (content: ReactNode) => (
    <ContextSidebarProvider>
      <ContextSidebarOutlet testId="record" />
      {content}
    </ContextSidebarProvider>
  );
  const view = render(layout(page), {
    wrapper: queryClientWrapper(createTestQueryClient()),
  });
  return {
    ...view,
    showPage: (next: ReactNode) => view.rerender(layout(next)),
  };
}

/** The table row that holds this text. */
export function rowOf(text: string): HTMLElement {
  const row = screen
    .getAllByText(text)
    .map((element) => element.closest('tr'))
    .find((element) => element !== null);
  if (!row) throw new Error(`No row shows ${text}`);
  return row;
}

/** The first cell of each row, in the order on screen. */
export function visibleLabels(labels: string[]): string[] {
  return screen
    .getAllByRole('row')
    .flatMap(
      (row) =>
        labels.find((label) =>
          row.querySelector('td')?.textContent?.includes(label),
        ) ?? [],
    );
}

export async function confirmDialog(world: {
  confirm: ConfirmDialog | null;
}): Promise<void> {
  await act(async () => world.confirm?.onConfirm());
}
