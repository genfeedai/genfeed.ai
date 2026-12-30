import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { ContentFormat, TurboRunItemStatus } from '@genfeedai/contracts';
import type { ITurboRunItem } from '@genfeedai/contracts/interfaces';
import type { QueryClient } from '@tanstack/react-query';
import { render as rtlRender, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findAllPages: vi.fn(),
  getMembersService: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => mocks.getMembersService,
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

vi.mock('@ui/primitives/select', () => ({
  Select: ({
    children,
    onValueChange,
    value,
  }: {
    children: ReactNode;
    onValueChange: (value: string) => void;
    value?: string;
  }) => (
    <div data-testid="assignee-select" data-value={value ?? ''}>
      {children}
      <button type="button" onClick={() => onValueChange('user-1')}>
        Choose user-1
      </button>
      <button type="button" onClick={() => onValueChange('')}>
        Choose nobody
      </button>
    </div>
  ),
  SelectContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  SelectItem: ({ children, value }: { children: ReactNode; value: string }) => (
    <div data-value={value}>{children}</div>
  ),
  SelectTrigger: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  SelectValue: ({ placeholder }: { placeholder?: string }) => (
    <div>{placeholder}</div>
  ),
}));

import ReviewAssignmentPanel from './ReviewAssignmentPanel';

function render(
  ui: ReactElement,
  client: QueryClient = createTestQueryClient(),
) {
  return rtlRender(ui, { wrapper: queryClientWrapper(client) });
}

const baseItem: ITurboRunItem = {
  turboRunId: 'batch-1',
  createdAt: '2026-08-19T10:00:00.000Z',
  format: ContentFormat.IMAGE,
  id: 'item-1',
  status: TurboRunItemStatus.COMPLETED,
};

describe('ReviewAssignmentPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findAllPages.mockResolvedValue([
      {
        isActive: true,
        isDeleted: false,
        user: { handle: 'jane' },
        userFullName: 'Jane Doe',
        userId: 'user-1',
      },
      {
        isActive: true,
        isDeleted: false,
        user: { email: 'secret@example.com', handle: 'sam' },
        userEmail: 'secret@example.com',
        userFullName: 'Sam Lee',
        userId: 'user-2',
      },
      {
        isActive: false,
        isDeleted: false,
        user: { handle: 'inactive' },
        userFullName: 'Inactive Member',
        userId: 'user-inactive',
      },
    ]);
    mocks.getMembersService.mockResolvedValue({
      findAllPages: mocks.findAllPages,
    });
  });

  it('shows Unassigned and lists teammates by name/handle only', async () => {
    render(
      <ReviewAssignmentPanel
        isActioning={false}
        item={baseItem}
        onAssign={vi.fn()}
        onUnassign={vi.fn()}
      />,
    );

    expect(screen.getByTestId('assignee-select')).toHaveAttribute(
      'data-value',
      '',
    );

    await waitFor(() => {
      expect(screen.getByText('Jane Doe (@jane)')).toBeInTheDocument();
      expect(screen.getByText('Sam Lee (@sam)')).toBeInTheDocument();
    });

    expect(screen.queryByText('secret@example.com')).not.toBeInTheDocument();
    expect(screen.queryByText('Inactive Member')).not.toBeInTheDocument();
  });

  it('lists a teammate without a name by handle, never by email', async () => {
    mocks.findAllPages.mockResolvedValue([
      {
        isActive: true,
        isDeleted: false,
        user: { email: 'secret@example.com', handle: 'sam' },
        userEmail: 'secret@example.com',
        userFullName: 'secret@example.com',
        userId: 'user-2',
      },
    ]);
    render(
      <ReviewAssignmentPanel
        isActioning={false}
        item={baseItem}
        onAssign={vi.fn()}
        onUnassign={vi.fn()}
      />,
    );

    expect(await screen.findByText('sam')).toBeInTheDocument();
    expect(screen.queryByText(/secret@example\.com/)).not.toBeInTheDocument();
  });

  it('saves the picked teammate at once, and nobody again', async () => {
    const onAssign = vi.fn();
    const onUnassign = vi.fn();
    const user = userEvent.setup();

    const { rerender } = render(
      <ReviewAssignmentPanel
        isActioning={false}
        item={baseItem}
        onAssign={onAssign}
        onUnassign={onUnassign}
      />,
    );

    await waitFor(() => {
      expect(screen.getAllByText('Jane Doe (@jane)').length).toBeGreaterThan(0);
    });

    await user.click(screen.getByRole('button', { name: 'Choose user-1' }));
    expect(onAssign).toHaveBeenCalledWith('item-1', 'user-1');

    rerender(
      <ReviewAssignmentPanel
        isActioning={false}
        item={{
          ...baseItem,
          assignee: {
            displayName: 'Jane Doe',
            handle: 'jane',
            id: 'user-1',
          },
          assigneeId: 'user-1',
        }}
        onAssign={onAssign}
        onUnassign={onUnassign}
      />,
    );

    expect(screen.getAllByText('Jane Doe (@jane)').length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: 'Choose nobody' }));
    expect(onUnassign).toHaveBeenCalledWith('item-1');
  });

  it('lets the operator unassign an unavailable former member', async () => {
    const onUnassign = vi.fn();
    const user = userEvent.setup();

    render(
      <ReviewAssignmentPanel
        isActioning={false}
        item={{
          ...baseItem,
          assigneeId: 'user-gone',
        }}
        onAssign={vi.fn()}
        onUnassign={onUnassign}
      />,
    );

    expect(screen.getByText('Unavailable member')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Choose nobody' }));
    expect(onUnassign).toHaveBeenCalledWith('item-1');
  });

  it('lists the cached teammates at once when the panel opens again', async () => {
    const client = createTestQueryClient();
    const { unmount } = render(
      <ReviewAssignmentPanel
        isActioning={false}
        item={baseItem}
        onAssign={vi.fn()}
        onUnassign={vi.fn()}
      />,
      client,
    );
    expect(await screen.findByText('Jane Doe (@jane)')).toBeInTheDocument();
    unmount();

    mocks.findAllPages.mockReturnValue(new Promise(() => undefined));
    render(
      <ReviewAssignmentPanel
        isActioning={false}
        item={baseItem}
        onAssign={vi.fn()}
        onUnassign={vi.fn()}
      />,
      client,
    );

    expect(screen.getByText('Jane Doe (@jane)')).toBeInTheDocument();
    expect(screen.getByText('Sam Lee (@sam)')).toBeInTheDocument();
  });
});
