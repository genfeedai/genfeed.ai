import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScheduledItem } from '@/features/automation/props/scheduled.props';
import { useScheduledItems } from './use-scheduled-items';

interface FakeBackend {
  agentActive: Record<string, boolean>;
  errors: string[];
  failNext: Set<'execute' | 'updateSchedule'>;
  listRequests: unknown[];
  queries: Array<{
    queryFn: (service: unknown, signal: AbortSignal) => Promise<unknown>;
    queryKey: unknown[];
  }>;
  runAgents: string[];
  runWorkflows: string[];
  workflowPages: Array<Array<{ id: string }>>;
  workflowRows: unknown[];
  workflowSchedules: Record<
    string,
    { isScheduleEnabled: boolean; schedule: string; timezone: string }
  >;
}

const backend = vi.hoisted(
  (): FakeBackend => ({
    agentActive: {},
    errors: [],
    failNext: new Set(),
    listRequests: [],
    queries: [],
    runAgents: [],
    runWorkflows: [],
    workflowPages: [],
    workflowRows: [],
    workflowSchedules: {},
  }),
);

const fakeWorkflowService = {
  execute: async (id: string) => {
    if (backend.failNext.delete('execute')) {
      throw new Error('boom');
    }
    backend.runWorkflows.push(id);
  },
  listPage: async (request: { page: number }) => {
    backend.listRequests.push(request);
    return {
      items: backend.workflowPages[request.page - 1] ?? [],
      pagination: { pages: backend.workflowPages.length },
    };
  },
  updateSchedule: async (
    id: string,
    body: { isScheduleEnabled: boolean; schedule: string; timezone: string },
  ) => {
    if (backend.failNext.delete('updateSchedule')) {
      throw new Error('boom');
    }
    backend.workflowSchedules[id] = body;
  },
};

const fakeAgentService = {
  runNow: async (id: string) => {
    backend.runAgents.push(id);
  },
  setActive: async (id: string, isActive: boolean) => {
    backend.agentActive[id] = isActive;
  },
};

vi.mock('@hooks/auth/use-authed-query/use-authed-query', () => ({
  useAuthedQuery: (options: FakeBackend['queries'][number]) => {
    backend.queries.push(options);
    const isWorkflows = options.queryKey.includes('workflows');
    return {
      data: isWorkflows ? backend.workflowRows : [],
      error: null,
      isLoading: false,
      refetch: vi.fn(),
    };
  },
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: { name?: string }) => async () =>
    String(factory.name).includes('createWorkflowApiService')
      ? fakeWorkflowService
      : fakeAgentService,
}));

vi.mock('@services/automation/agent-strategies.service', () => ({
  AgentStrategiesService: { getInstance: vi.fn() },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: (message: string) => {
        backend.errors.push(message);
      },
    }),
  },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

const WORKFLOW_ITEM: ScheduledItem = {
  cadence: { cron: '0 12 * * *', kind: 'cron' },
  id: 'wf-1',
  kind: 'workflow',
  lastRunAt: null,
  name: 'Clip to Reel',
  nextRunAt: '2026-12-07T12:00:00.000Z',
  status: 'active',
  timezone: 'Europe/Paris',
};
const AGENT_ITEM: ScheduledItem = {
  cadence: { frequency: 'daily', kind: 'frequency' },
  id: 'agent-1',
  kind: 'agent',
  lastRunAt: null,
  name: 'Trend scanner',
  nextRunAt: null,
  status: 'paused',
  timezone: 'UTC',
};

function setup() {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>
      {children}
    </QueryClientProvider>
  );
  return renderHook(
    () => useScheduledItems({ brandId: 'brand-1', isReady: true }),
    {
      wrapper,
    },
  );
}

describe('useScheduledItems', () => {
  beforeEach(() => {
    backend.agentActive = {};
    backend.errors = [];
    backend.failNext = new Set();
    backend.listRequests = [];
    backend.queries = [];
    backend.runAgents = [];
    backend.runWorkflows = [];
    backend.workflowPages = [];
    backend.workflowRows = [];
    backend.workflowSchedules = {};
  });

  it('reads every page of scheduled workflows for the brand', async () => {
    backend.workflowPages = [[{ id: 'a' }], [{ id: 'b' }]];
    setup();
    const workflows = backend.queries.find((query) =>
      query.queryKey.includes('workflows'),
    );

    const result = await workflows?.queryFn(
      fakeWorkflowService,
      new AbortController().signal,
    );

    expect(result).toEqual([{ id: 'a' }, { id: 'b' }]);
    expect(backend.listRequests).toEqual([
      { brandId: 'brand-1', limit: 100, page: 1, scheduled: true },
      { brandId: 'brand-1', limit: 100, page: 2, scheduled: true },
    ]);
  });

  it('pauses a workflow by keeping its cron and timezone and switching the schedule off', async () => {
    const { result } = setup();

    await act(() => result.current.onToggle(WORKFLOW_ITEM));

    expect(backend.workflowSchedules).toEqual({
      'wf-1': {
        isScheduleEnabled: false,
        schedule: '0 12 * * *',
        timezone: 'Europe/Paris',
      },
    });
    expect(backend.agentActive).toEqual({});
  });

  it('resumes a paused agent through its own API', async () => {
    const { result } = setup();

    await act(() => result.current.onToggle(AGENT_ITEM));

    expect(backend.agentActive).toEqual({ 'agent-1': true });
    expect(backend.workflowSchedules).toEqual({});
  });

  it('runs a workflow or an agent through the matching API', async () => {
    const { result } = setup();

    await act(() => result.current.onRunNow(WORKFLOW_ITEM));
    await act(() => result.current.onRunNow(AGENT_ITEM));

    expect(backend.runWorkflows).toEqual(['wf-1']);
    expect(backend.runAgents).toEqual(['agent-1']);
  });

  it('tells the viewer when a run or an update fails', async () => {
    backend.failNext = new Set(['execute', 'updateSchedule']);
    const { result } = setup();

    await act(() => result.current.onRunNow(WORKFLOW_ITEM));
    await act(() => result.current.onToggle(WORKFLOW_ITEM));

    expect(backend.errors).toEqual([
      "Couldn't start the run.",
      "Couldn't update the schedule.",
    ]);
    expect(backend.runWorkflows).toEqual([]);
    expect(backend.workflowSchedules).toEqual({});
  });
});
