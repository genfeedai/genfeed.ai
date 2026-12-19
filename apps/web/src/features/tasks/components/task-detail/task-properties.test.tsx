import '@testing-library/jest-dom/vitest';
import { Member } from '@models/organization/member.model';
import type { Task } from '@services/management/tasks.service';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({
    getToken: async () => 'token',
    orgId: 'org-1',
    sessionId: 'session-1',
    userId: 'user-ana',
  }),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brands: [], organizationId: 'org-1' }),
}));

const roster = vi.hoisted(() => ({ rows: [] as unknown[] }));

vi.mock('@services/organization/members.service', () => ({
  MembersService: {
    getInstance: () => ({ findAllPages: async () => roster.rows }),
  },
}));

import TaskProperties from './task-properties';

function member(
  userId: string,
  user: { email: string; firstName?: string; lastName?: string },
  role = { key: 'creator', label: 'Creator' },
): Member {
  return new Member({
    id: `member-${userId}`,
    isActive: true,
    isDeleted: false,
    role: { id: `role-${userId}`, ...role },
    roleKey: role.key,
    user: { id: userId, ...user },
    userId,
  } as ConstructorParameters<typeof Member>[0]);
}

function renderProperties(task: Partial<Task>) {
  const onChange = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TaskProperties
        onChange={onChange}
        task={
          {
            createdAt: '2026-01-01T00:00:00.000Z',
            id: 'task-1',
            priority: 'medium',
            status: 'todo',
            updatedAt: '2026-01-01T00:00:00.000Z',
            ...task,
          } as Task
        }
      />
    </QueryClientProvider>,
  );
  return {
    assignee: screen.getByRole('combobox', { name: 'Assign to' }),
    onChange,
  };
}

describe('TaskProperties assignee', () => {
  beforeEach(() => {
    roster.rows = [
      member('user-ana', { email: 'ana@example.test' }),
      member('user-sam', {
        email: 'sam@example.test',
        firstName: 'Sam',
        lastName: 'Lee',
      }),
    ];
  });

  it('lists a member without a name by email', async () => {
    const user = userEvent.setup();
    const { assignee, onChange } = renderProperties({});

    await user.click(assignee);
    await user.click(
      await screen.findByRole('option', { name: /ana@example\.test/ }),
    );

    expect(onChange).toHaveBeenCalledWith({ assigneeUserId: 'user-ana' });
  });

  it('shows the email of an assigned member without a name', async () => {
    const { assignee } = renderProperties({ assigneeUserId: 'user-ana' });

    await waitFor(() => expect(assignee).toHaveTextContent('ana@example.test'));
  });

  it('sets an assigned task back to unassigned', async () => {
    const user = userEvent.setup();
    const { assignee, onChange } = renderProperties({
      assigneeUserId: 'user-sam',
    });

    await user.click(assignee);
    await user.click(await screen.findByRole('option', { name: 'Unassigned' }));

    expect(onChange).toHaveBeenCalledWith({ assigneeUserId: null });
  });

  it('keeps a person whose role label mentions an agent', async () => {
    roster.rows = [
      member(
        'user-kim',
        { email: 'kim@example.test', firstName: 'Kim', lastName: 'Park' },
        { key: 'admin', label: 'Agent manager' },
      ),
    ];
    const user = userEvent.setup();
    const { assignee } = renderProperties({});

    await user.click(assignee);

    expect(
      await screen.findByRole('option', { name: /Kim Park/ }),
    ).toBeVisible();
  });

  it('does not call a task unassigned when its assignee left the workspace', async () => {
    const { assignee } = renderProperties({ assigneeUserId: 'user-gone' });

    expect(await screen.findByText('Unavailable member')).toBeVisible();
    expect(assignee).not.toHaveTextContent('Unassigned');
  });
});
