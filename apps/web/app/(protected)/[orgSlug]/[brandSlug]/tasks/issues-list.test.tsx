import { selectFilterOption } from '@app-tests/filter-menu.helpers';
import { paginatedResponse } from '@app-tests/paginated-response';
import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { viewMenuTrigger } from '@app-tests/view-menu.helpers';
import '@testing-library/jest-dom/vitest';
import { ITEMS_PER_PAGE } from '@genfeedai/contracts/constants';
import type { QueryClient } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

import IssuesList from './issues-list';

vi.mock('@/features/tasks/components/task-detail/task-detail-modal', () => ({
  default: ({
    neighbourIds,
    onClose,
    onOpenTask,
    taskId,
  }: {
    neighbourIds: { next: string | null; previous: string | null };
    onClose: () => void;
    onOpenTask: (taskId: string) => void;
    taskId: string;
  }) => (
    <div data-testid="task-detail-modal">
      <span>{taskId}</span>
      <span data-testid="neighbours">
        {String(neighbourIds.previous)}|{String(neighbourIds.next)}
      </span>
      <button onClick={onClose} type="button">
        close modal
      </button>
      <button onClick={() => onOpenTask('other-task')} type="button">
        open other
      </button>
    </div>
  ),
}));

const mocks = vi.hoisted(() => ({
  isOwner: false,
  logError: vi.fn(),
  findOne: vi.fn(),
  getService: vi.fn(),
  list: vi.fn(),
  notifyError: vi.fn(),
  organizationId: 'org-1',
  replace: vi.fn(),
  searchParams: new URLSearchParams(),
  updateTask: vi.fn(),
}));

vi.mock(
  '@genfeedai/contexts/user/organization-context/organization-context',
  () => ({
    useRoutedOrganization: () => ({
      organizations: [{ id: mocks.organizationId, isOwner: mocks.isOwner }],
    }),
  }),
);

vi.mock('@services/core/logger.service', () => ({
  logger: { error: mocks.logError },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: mocks.notifyError }),
  },
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => mocks.getService,
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brandId: null, organizationId: mocks.organizationId }),
}));

function renderIssuesList(client: QueryClient = createTestQueryClient()) {
  return render(<IssuesList />, { wrapper: queryClientWrapper(client) });
}

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    href: (path: string) => `/acme/moonrise${path}`,
  }),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: vi.fn(), replace: mocks.replace }),
  useSearchParams: () => mocks.searchParams,
}));

vi.mock('@ui/navigation/pagination/auto-pagination/AutoPagination', () => ({
  default: ({
    totals,
  }: {
    totals?: { totalDocs: number; totalPages: number };
  }) => (
    <nav
      aria-label="pagination"
      data-total-docs={totals?.totalDocs}
      data-total-pages={totals?.totalPages}
    />
  ),
}));

describe('IssuesList view controls', () => {
  beforeEach(() => {
    mocks.searchParams = new URLSearchParams();
    mocks.replace.mockReset();
    mocks.getService.mockReset();
    mocks.list.mockReset();
    mocks.list.mockResolvedValue(
      paginatedResponse([], { totalDocs: 61, totalPages: 5 }),
    );
    mocks.getService.mockResolvedValue({ findAllPage: mocks.list });
  });

  it('reports a failed list request', async () => {
    const error = new Error('Request failed');
    mocks.list.mockRejectedValueOnce(error);
    renderIssuesList();
    await waitFor(() =>
      expect(mocks.logError).toHaveBeenCalledWith(
        'Failed to load tasks',
        error,
      ),
    );
  });

  it('reloads the list from the Refresh button', async () => {
    renderIssuesList();
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
  });

  it('shows a table skeleton while loading before the empty card', async () => {
    let resolveList: (value: unknown) => void = () => undefined;
    mocks.list.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveList = resolve;
      }),
    );

    renderIssuesList();

    expect(screen.getByTestId('skeleton-table')).toBeVisible();
    expect(screen.queryByText('No tasks yet')).not.toBeInTheDocument();
    expect(screen.queryByText('All Statuses')).not.toBeInTheDocument();

    resolveList(paginatedResponse([]));

    expect(await screen.findByText('No tasks yet')).toBeVisible();
    expect(screen.queryByTestId('skeleton-table')).not.toBeInTheDocument();
  });

  it('shows the Tasks icon in the empty card', async () => {
    const { container } = renderIssuesList();

    await screen.findByText('No tasks yet');
    expect(
      container.querySelector('.lucide-clipboard-check'),
    ).toBeInTheDocument();
  });

  it('start-empty surface is only the empty card with a create CTA (no toolbar)', async () => {
    renderIssuesList();

    expect(await screen.findByText('No tasks yet')).toBeVisible();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Tasks' }),
    ).toHaveClass('sr-only');

    // Primary CTA lives inside the empty card, not the action bar.
    expect(screen.getByRole('button', { name: 'New Task' })).toBeVisible();
    expect(
      screen.queryByRole('group', { name: 'View' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('All Statuses')).not.toBeInTheDocument();
  });

  it('names the view controls and exposes their selected state once tasks exist', async () => {
    mocks.list.mockResolvedValue(
      paginatedResponse(
        [
          {
            id: 'task-1',
            identifier: 'TASK-1',
            priority: 'medium',
            status: 'todo',
            title: 'Ship empty-state CTA',
            updatedAt: new Date().toISOString(),
          },
        ],
        { totalDocs: 61, totalPages: 5 },
      ),
    );

    renderIssuesList();

    expect(await screen.findByText('Ship empty-state CTA')).toBeVisible();

    const user = userEvent.setup();
    expect(viewMenuTrigger('List view')).toBeVisible();

    await user.click(viewMenuTrigger());
    expect(
      await screen.findByRole('menuitemradio', { name: 'List view' }),
    ).toBeChecked();
    expect(
      screen.getByRole('menuitemradio', { name: 'Kanban view' }),
    ).not.toBeChecked();

    await user.click(
      screen.getByRole('menuitemradio', { name: 'Kanban view' }),
    );

    expect(mocks.replace).toHaveBeenCalledWith('/?view=kanban', {
      scroll: false,
    });
  });
});

it('keeps failed tasks visible in the shared table and opens their details', async () => {
  mocks.list.mockResolvedValue(
    paginatedResponse(
      [
        {
          id: 'failed-task',
          identifier: 'QA-9',
          priority: 'high',
          status: 'failed',
          title: 'Recover the failed publish',
          updatedAt: new Date().toISOString(),
        },
      ],
      { totalDocs: 61, totalPages: 5 },
    ),
  );
  mocks.getService.mockResolvedValue({ findAllPage: mocks.list });
  renderIssuesList();
  const title = await screen.findByRole('link', {
    name: 'Recover the failed publish',
  });
  // The name opens the task over the list; it never leaves for the page.
  expect(title).toHaveAttribute('href', '/?taskId=failed-task');
  expect(screen.queryByText('QA-9')).not.toBeInTheDocument();
  expect(screen.getByRole('table', { name: 'Tasks' })).toBeVisible();
  expect(screen.getByRole('columnheader', { name: 'Task' })).toBeVisible();
  expect(
    screen.queryByRole('columnheader', { name: 'Updated' }),
  ).not.toBeInTheDocument();
  // Wide screens read status and priority from their own columns; a phone has
  // no room for those, so the task cell repeats both.
  const statuses = screen.getAllByRole('combobox', {
    name: 'Status for Recover the failed publish',
  });
  expect(statuses).toHaveLength(2);
  for (const status of statuses) {
    expect(status).toHaveTextContent('Failed');
  }
  expect(
    screen.getAllByRole('combobox', {
      name: 'Priority for Recover the failed publish',
    }),
  ).toHaveLength(2);
  fireEvent.click(title);
  expect(mocks.replace).not.toHaveBeenCalled();
  fireEvent.click(
    screen
      .getByRole('table', { name: 'Tasks' })
      .querySelector('tbody tr') as HTMLElement,
  );
  expect(mocks.replace).toHaveBeenCalledWith('/?taskId=failed-task', {
    scroll: false,
  });
});

/** The select in its own column, not the copy phones show under the title. */
async function findColumnSelect(name: string): Promise<HTMLElement> {
  const selects = await screen.findAllByRole('combobox', { name });
  const columnSelect = selects.at(-1);
  if (!columnSelect) {
    throw new Error(`No select named "${name}".`);
  }

  return columnSelect;
}

describe('IssuesList inline editing and deep links', () => {
  const failedTask = {
    id: 'failed-task',
    identifier: 'QA-9',
    priority: 'high',
    status: 'failed',
    title: 'Recover the failed publish',
    updatedAt: new Date().toISOString(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.releasePointerCapture = vi.fn();
    Element.prototype.scrollIntoView = vi.fn();
    mocks.searchParams = new URLSearchParams();
    mocks.list.mockResolvedValue(
      paginatedResponse([failedTask], { totalDocs: 61, totalPages: 5 }),
    );
    mocks.updateTask.mockResolvedValue(failedTask);
    mocks.getService.mockResolvedValue({
      findOne: mocks.findOne,
      findAllPage: mocks.list,
      updateTask: mocks.updateTask,
    });
  });

  it('clears errors on cancel and keeps prefix setup away from regular members', async () => {
    mocks.isOwner = false;
    const createTask = vi
      .fn()
      .mockRejectedValue(
        new Error('Organization must have a prefix set before creating tasks'),
      );
    mocks.getService.mockResolvedValue({ findAllPage: mocks.list, createTask });
    renderIssuesList();
    fireEvent.click(await screen.findByRole('button', { name: 'New Task' }));
    fireEvent.change(screen.getByPlaceholderText('Task title'), {
      target: { value: 'Draft' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create Task' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/owner/);
    expect(screen.queryByRole('button', { name: 'Set prefix' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(await screen.findByRole('button', { name: 'New Task' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('lets the owner set a permanent prefix once without losing the draft', async () => {
    mocks.isOwner = true;
    const patch = vi.fn().mockResolvedValue({ prefix: 'ABC' });
    const createTask = vi
      .fn()
      .mockRejectedValueOnce(
        new Error('Organization must have a prefix set before creating tasks'),
      )
      .mockResolvedValueOnce({});
    mocks.getService.mockResolvedValue({
      findAllPage: mocks.list,
      createTask,
      patch,
    });
    renderIssuesList();
    fireEvent.click(await screen.findByRole('button', { name: 'New Task' }));
    fireEvent.change(screen.getByPlaceholderText('Task title'), {
      target: { value: 'Draft' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create Task' }));
    const save = await screen.findByRole('button', { name: 'Set prefix' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Task prefix'), {
      target: { value: 'abc' },
    });
    fireEvent.click(save);
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith('org-1', { prefix: 'ABC' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Set prefix' })).toBeNull(),
    );
    expect(screen.getByDisplayValue('Draft')).toBeTruthy();
    expect(createTask).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Create Task' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    mocks.isOwner = false;
  });

  it('explains a missing prefix and preserves the draft for retry', async () => {
    const createTask = vi
      .fn()
      .mockRejectedValueOnce(
        new Error('Organization must have a prefix set before creating tasks'),
      )
      .mockResolvedValueOnce({});
    mocks.getService.mockResolvedValue({ findAllPage: mocks.list, createTask });
    renderIssuesList();
    fireEvent.click(await screen.findByRole('button', { name: 'New Task' }));
    const input = screen.getByPlaceholderText('Task title');
    fireEvent.change(input, { target: { value: 'Draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Task' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/prefix/);
    expect(screen.getByDisplayValue('Draft')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Create Task' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(createTask).toHaveBeenCalledTimes(2);
  });

  it('opens the task modal from the taskId query param', async () => {
    mocks.searchParams = new URLSearchParams('taskId=failed-task');

    renderIssuesList();

    expect(await screen.findByTestId('task-detail-modal')).toBeVisible();
    expect(mocks.findOne).not.toHaveBeenCalled();
  });

  it('opens the modal for a task outside the current page', async () => {
    mocks.searchParams = new URLSearchParams('taskId=missing-task');

    renderIssuesList();

    expect(await screen.findByTestId('task-detail-modal')).toHaveTextContent(
      'missing-task',
    );
    expect(screen.getByTestId('neighbours')).toHaveTextContent('null|null');
  });

  it('closes the modal by dropping the taskId and keeping the rest of the URL', async () => {
    mocks.searchParams = new URLSearchParams(
      'status=failed&taskId=failed-task',
    );
    const user = userEvent.setup();

    renderIssuesList();
    await user.click(
      await screen.findByRole('button', { name: 'close modal' }),
    );

    expect(mocks.replace).toHaveBeenCalledWith('/?status=failed', {
      scroll: false,
    });
  });

  it('shows no description link in the row', async () => {
    mocks.list.mockResolvedValue(
      paginatedResponse(
        [{ ...failedTask, description: 'Rewrite the caption' }],
        {
          totalDocs: 1,
          totalPages: 1,
        },
      ),
    );
    renderIssuesList();

    await screen.findByRole('link', { name: 'Recover the failed publish' });
    expect(
      screen.queryByRole('link', { name: /Rewrite the caption/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Rewrite the caption').closest('a')).toBeNull();
  });

  it('updates status inline and reloads the list', async () => {
    const user = userEvent.setup();
    renderIssuesList();

    await user.click(
      await findColumnSelect('Status for Recover the failed publish'),
    );
    await user.click(await screen.findByRole('option', { name: 'Done' }));

    await waitFor(() =>
      expect(mocks.updateTask).toHaveBeenCalledWith('failed-task', {
        status: 'done',
      }),
    );
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
  });

  it('updates status from under the title, where phones show it', async () => {
    const user = userEvent.setup();
    renderIssuesList();

    const title = await screen.findByRole('link', {
      name: 'Recover the failed publish',
    });
    const titleCell = title.closest('td');
    if (!titleCell) {
      throw new Error('The task title is not in a table cell.');
    }

    await user.click(
      within(titleCell).getByRole('combobox', {
        name: 'Status for Recover the failed publish',
      }),
    );
    await user.click(await screen.findByRole('option', { name: 'Done' }));

    await waitFor(() =>
      expect(mocks.updateTask).toHaveBeenCalledWith('failed-task', {
        status: 'done',
      }),
    );
  });

  it('surfaces a failed inline update', async () => {
    mocks.updateTask.mockRejectedValue(new Error('boom'));
    const user = userEvent.setup();
    renderIssuesList();

    await user.click(
      await findColumnSelect('Priority for Recover the failed publish'),
    );
    await user.click(await screen.findByRole('option', { name: 'Critical' }));

    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith(
        'Could not update task. Please try again.',
      ),
    );
  });
});

describe('IssuesList URL view state', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.list.mockResolvedValue(
      paginatedResponse(
        [
          {
            id: 'task-1',
            identifier: 'TASK-1',
            priority: 'medium',
            status: 'todo',
            title: 'Ship empty-state CTA',
            updatedAt: new Date().toISOString(),
          },
        ],
        { totalDocs: 61, totalPages: 5 },
      ),
    );
    mocks.getService.mockResolvedValue({ findAllPage: mocks.list });
  });

  it('restores the kanban view and status filter from the URL', async () => {
    mocks.searchParams = new URLSearchParams('view=kanban&status=todo');

    renderIssuesList();

    expect(await screen.findByTestId('tasks-kanban-board')).toBeVisible();
    expect(viewMenuTrigger('Kanban view')).toBeInTheDocument();
    expect(mocks.list).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'todo' }),
      expect.any(AbortSignal),
    );
  });
});

describe('IssuesList search', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.releasePointerCapture = vi.fn();
    Element.prototype.scrollIntoView = vi.fn();
    mocks.searchParams = new URLSearchParams();
    mocks.getService.mockResolvedValue({ findAllPage: mocks.list });
  });

  it('searches tasks on the server with the term in the URL', async () => {
    mocks.searchParams = new URLSearchParams('q=empty-state');
    mocks.list.mockResolvedValue(
      paginatedResponse(
        [
          {
            id: 'task-1',
            identifier: 'TASK-1',
            priority: 'medium',
            status: 'todo',
            title: 'Ship empty-state CTA',
            updatedAt: new Date().toISOString(),
          },
        ],
        { totalDocs: 61, totalPages: 5 },
      ),
    );

    renderIssuesList();

    expect(await screen.findByText('Ship empty-state CTA')).toBeVisible();
    expect(mocks.list).toHaveBeenCalledWith(
      expect.objectContaining({ search: 'empty-state' }),
      expect.any(AbortSignal),
    );
    expect(screen.getByRole('textbox', { name: 'Search tasks' })).toHaveValue(
      'empty-state',
    );
  });

  it('keeps the search field when a search matches nothing', async () => {
    mocks.searchParams = new URLSearchParams('q=zzz');
    mocks.list.mockResolvedValue(
      paginatedResponse([], { totalDocs: 61, totalPages: 5 }),
    );

    renderIssuesList();

    expect(await screen.findByText('No matching tasks')).toBeVisible();
    expect(screen.getByRole('textbox', { name: 'Search tasks' })).toHaveValue(
      'zzz',
    );
  });
});

describe('IssuesList pagination', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.releasePointerCapture = vi.fn();
    Element.prototype.scrollIntoView = vi.fn();
    mocks.searchParams = new URLSearchParams();
    mocks.list.mockResolvedValue(
      paginatedResponse([], { totalDocs: 61, totalPages: 5 }),
    );
    mocks.getService.mockResolvedValue({ findAllPage: mocks.list });
  });

  it('requests the server page from the URL with the page size', async () => {
    mocks.searchParams = new URLSearchParams('page=3');
    renderIssuesList();

    await waitFor(() =>
      expect(mocks.list).toHaveBeenCalledWith(
        expect.objectContaining({ limit: ITEMS_PER_PAGE, page: 3 }),
        expect.any(AbortSignal),
      ),
    );
  });

  it('defaults to the first page and renders pagination once tasks exist', async () => {
    mocks.list.mockResolvedValue(
      paginatedResponse(
        [
          {
            id: 'task-1',
            identifier: 'TASK-1',
            priority: 'medium',
            status: 'todo',
            title: 'Paginated task',
            updatedAt: new Date().toISOString(),
          },
        ],
        { totalDocs: 61, totalPages: 5 },
      ),
    );
    renderIssuesList();

    expect(await screen.findByText('Paginated task')).toBeVisible();
    expect(
      screen.getByRole('navigation', { name: 'pagination' }),
    ).toHaveAttribute('data-total-docs', '61');
    expect(
      screen.getByRole('navigation', { name: 'pagination' }),
    ).toHaveAttribute('data-total-pages', '5');
    expect(mocks.list).toHaveBeenCalledWith(
      expect.objectContaining({ limit: ITEMS_PER_PAGE, page: 1 }),
      expect.any(AbortSignal),
    );
    expect(
      screen.getByRole('navigation', { name: 'pagination' }),
    ).toBeVisible();
  });

  it('drops the page param when the status filter changes', async () => {
    mocks.searchParams = new URLSearchParams('page=2&status=todo');
    mocks.list.mockResolvedValue(
      paginatedResponse(
        [
          {
            id: 'task-1',
            identifier: 'TASK-1',
            priority: 'medium',
            status: 'todo',
            title: 'Filtered task',
            updatedAt: new Date().toISOString(),
          },
        ],
        { totalDocs: 61, totalPages: 5 },
      ),
    );
    const user = userEvent.setup();
    renderIssuesList();
    await screen.findByText('Filtered task');

    await selectFilterOption(user, 'Status', 'All Statuses');

    expect(mocks.replace).toHaveBeenCalledWith('/', { scroll: false });
  });
});

describe('IssuesList return visits', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.organizationId = 'org-1';
    mocks.searchParams = new URLSearchParams();
    mocks.list.mockResolvedValue(
      paginatedResponse(
        [
          {
            id: 'task-1',
            identifier: 'TASK-1',
            priority: 'medium',
            status: 'todo',
            title: 'Ship empty-state CTA',
            updatedAt: new Date().toISOString(),
          },
        ],
        { totalDocs: 1, totalPages: 1 },
      ),
    );
    mocks.getService.mockResolvedValue({ findAllPage: mocks.list });
  });

  it('paints the cached tasks at once when coming back', async () => {
    const client = createTestQueryClient();
    const firstVisit = renderIssuesList(client);
    expect(await screen.findByText('Ship empty-state CTA')).toBeVisible();
    firstVisit.unmount();

    mocks.list.mockReturnValue(new Promise(() => {}));
    renderIssuesList(client);

    expect(screen.getByText('Ship empty-state CTA')).toBeVisible();
    expect(screen.queryByTestId('skeleton-table')).not.toBeInTheDocument();
  });

  it('never shows one organization’s tasks under another', async () => {
    const client = createTestQueryClient();
    const firstVisit = renderIssuesList(client);
    expect(await screen.findByText('Ship empty-state CTA')).toBeVisible();
    firstVisit.unmount();

    mocks.organizationId = 'org-2';
    mocks.list.mockReturnValue(new Promise(() => {}));
    renderIssuesList(client);

    expect(screen.getByTestId('skeleton-table')).toBeVisible();
    expect(screen.queryByText('Ship empty-state CTA')).not.toBeInTheDocument();
  });
});
