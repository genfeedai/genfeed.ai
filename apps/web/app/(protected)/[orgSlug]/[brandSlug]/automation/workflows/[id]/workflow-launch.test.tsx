import { NotificationsService } from '@services/core/notifications.service';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import WorkflowDetailPageClient from './WorkflowDetailPageClient';

const api = vi.hoisted(() => ({
  estimate: { availableCredits: 100, totalCredits: 12 } as {
    availableCredits: number;
    totalCredits: number | null;
  },
  execute: async (): Promise<{ id: string }> => ({ id: 'run-1' }),
  startedRuns: [] as string[],
}));
const dialog = vi.hoisted(() => ({
  questions: [] as Array<{
    message: string;
    onClose?: () => void;
    onConfirm: () => void;
  }>,
}));

vi.mock('next-intl', () => ({
  useTranslations:
    () => (key: string, values?: { estimate?: number; percent?: number }) =>
      [key, values?.percent, values?.estimate].filter(Boolean).join(' '),
}));
vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useConfirmModal: () => ({
      openConfirm: (question: (typeof dialog.questions)[number]) =>
        dialog.questions.push(question),
    }),
  }),
);
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@genfeedai/workflows/ui', () => ({
  useGeometryRunGuard: () => () => true,
}));
vi.mock(
  '@/features/workflows/components/editor/WorkflowEditorSectionTopbar',
  () => ({
    WorkflowEditorSectionTopbar: ({ onRun }: { onRun: () => void }) => (
      <button type="button" onClick={onRun}>
        Run
      </button>
    ),
  }),
);
vi.mock('@/features/workflows/hooks/useCloudWorkflow', () => ({
  useCloudWorkflow: () => ({ inputVariables: [] }),
}));
vi.mock('@/features/workflows/hooks/useWorkflowActionDefaults', () => ({
  useWorkflowActionDefaults: () => ({}),
}));
vi.mock('@/features/workflows/stores/cloud-workflow-store', () => ({
  useCloudWorkflowStore: { getState: () => ({ saveToCloud: async () => {} }) },
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    execute: async (workflowId: string) => {
      api.startedRuns.push(workflowId);
      return api.execute();
    },
    getCreditsEstimate: async () => api.estimate,
  }),
}));

vi.mock('@/features/workflows/nodes/merged-node-types', () => ({
  cloudNodeTypes: {},
}));
vi.mock(
  '@/features/workflows/components/editor/WorkflowEditorContextPanel',
  () => ({ WorkflowEditorContextPanel: () => null }),
);
vi.mock('@/features/workflows/components/editor/WorkflowCanvasTools', () => ({
  WorkflowCanvasTools: () => null,
}));

const messages: string[] = [];

beforeEach(() => {
  api.estimate = { availableCredits: 100, totalCredits: 12 };
  api.execute = async () => ({ id: 'run-1' });
  api.startedRuns.length = 0;
  dialog.questions.length = 0;
  messages.length = 0;
  vi.spyOn(NotificationsService.getInstance(), 'error').mockImplementation(
    (message) => {
      messages.push(message);
    },
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function clickRun(questionCount = 1) {
  fireEvent.click(screen.getByRole('button', { name: 'Run' }));
  await waitFor(() => expect(dialog.questions).toHaveLength(questionCount));
  return dialog.questions[questionCount - 1];
}

it('reports a refused workflow launch to the operator', async () => {
  api.execute = async () => {
    throw new Error('The conversation brand changed');
  };
  render(<WorkflowDetailPageClient workflowId="workflow-1" />);

  (await clickRun()).onConfirm();

  await waitFor(() =>
    expect(messages).toContain('The conversation brand changed'),
  );
});

it('asks with the price and starts only once confirmed', async () => {
  render(<WorkflowDetailPageClient workflowId="workflow-1" />);

  const question = await clickRun();
  expect(question.message).toBe('ordinary workflowEstimate 12');
  expect(api.startedRuns).toEqual([]);

  question.onConfirm();
  await waitFor(() => expect(api.startedRuns).toEqual(['workflow-1']));
});

it('names the share of what is left for a large run', async () => {
  api.estimate = { availableCredits: 40, totalCredits: 12 };
  render(<WorkflowDetailPageClient workflowId="workflow-1" />);

  expect((await clickRun()).message).toBe('large 30 workflowEstimate 12');
});

it('says a free run is free', async () => {
  api.estimate = { availableCredits: 0, totalCredits: 0 };
  render(<WorkflowDetailPageClient workflowId="workflow-1" />);

  expect((await clickRun()).message).toBe('free');
});

it('starts nothing when cancelled, and Run asks again', async () => {
  render(<WorkflowDetailPageClient workflowId="workflow-1" />);

  const question = await clickRun();
  await act(async () => question.onClose?.());
  expect(api.startedRuns).toEqual([]);

  (await clickRun(2)).onConfirm();
  await waitFor(() => expect(api.startedRuns).toEqual(['workflow-1']));
});

it('says when the balance does not cover the run, and starts nothing', async () => {
  api.estimate = { availableCredits: 11, totalCredits: 12 };
  render(<WorkflowDetailPageClient workflowId="workflow-1" />);

  fireEvent.click(screen.getByRole('button', { name: 'Run' }));

  await waitFor(() => expect(messages).toEqual(['insufficient']));
  expect(dialog.questions).toEqual([]);
  expect(api.startedRuns).toEqual([]);
});
