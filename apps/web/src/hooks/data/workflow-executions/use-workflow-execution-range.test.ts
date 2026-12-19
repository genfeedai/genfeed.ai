import { paginatedResponse } from '@app-tests/paginated-response';
import { createQueryWrapper } from '@hooks/tests/query-wrapper';
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkflowExecutionRange } from '@/hooks/data/workflow-executions/use-workflow-execution-range';

const { listMock } = vi.hoisted(() => ({ listMock: vi.fn() }));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({
    getToken: vi.fn(),
    isLoaded: true,
    orgId: 'org-1',
    userId: 'user-1',
  }),
}));
vi.mock('@helpers/auth/auth.helper', () => ({
  resolveAuthToken: async () => 'token',
}));
vi.mock('@genfeedai/services/automation/workflow-executions.service', () => ({
  WorkflowExecutionsService: { getInstance: () => ({ list: listMock }) },
}));

const range = {
  brandId: 'brand-1',
  from: new Date('2026-12-14T00:00:00.000Z'),
  to: new Date('2026-12-21T00:00:00.000Z'),
};

function render() {
  return renderHook(() => useWorkflowExecutionRange(range), {
    wrapper: createQueryWrapper(),
  });
}

describe('useWorkflowExecutionRange', () => {
  beforeEach(() => {
    listMock.mockReset();
  });

  it('loads every page of the range once per run', async () => {
    const pages = [
      [{ id: 'a' }, { id: 'b' }],
      [{ id: 'b' }, { id: 'c' }],
    ];
    listMock.mockImplementation(async ({ page }: { page: number }) =>
      paginatedResponse(pages[page - 1] ?? [], { totalDocs: 4, totalPages: 2 }),
    );
    const { result } = render();

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.executions.map(({ id }) => id)).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(result.current.isTruncated).toBe(false);
    expect(listMock.mock.calls[0]?.[0]).toMatchObject({
      brandId: 'brand-1',
      createdFrom: '2026-12-14T00:00:00.000Z',
      createdTo: '2026-12-21T00:00:00.000Z',
    });
  });

  it('says so when the range holds more runs than it loads', async () => {
    listMock.mockImplementation(async ({ page }: { page: number }) =>
      paginatedResponse([{ id: `run-${page}` }], {
        totalDocs: 5_000,
        totalPages: 50,
      }),
    );
    const { result } = render();

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.executions).toHaveLength(10);
    expect(result.current.isTruncated).toBe(true);
  });
});
