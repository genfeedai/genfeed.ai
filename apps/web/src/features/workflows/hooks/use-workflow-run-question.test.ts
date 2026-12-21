import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useWorkflowRunQuestion } from './use-workflow-run-question';

const mocks = vi.hoisted(() => ({
  availableCredits: 100,
  errors: [] as string[],
  isEstimate: false,
  questions: [] as Array<{
    message: string;
    onClose?: () => void;
    onConfirm: () => void;
  }>,
}));

vi.mock('next-intl', () => ({
  useTranslations:
    () => (key: string, values?: { name?: string; percent?: number }) =>
      [key, values?.name, values?.percent].filter(Boolean).join(' '),
}));
vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useConfirmModal: () => ({
      openConfirm: (question: (typeof mocks.questions)[number]) =>
        mocks.questions.push(question),
    }),
  }),
);
vi.mock('@genfeedai/workflows/ui/stores', () => ({
  useWorkflowStore: { getState: () => ({ workflowName: 'Teaser' }) },
}));
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: (message: string) => mocks.errors.push(message),
    }),
  },
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => {
  // 12 credits for each requested image.
  const getService = async () => ({
    getCreditsEstimate: async (
      _workflowId: string,
      { inputValues }: { inputValues: { count: number } },
    ) => ({
      availableCredits: mocks.availableCredits,
      hasInsufficientCredits: false,
      isEstimate: mocks.isEstimate,
      totalCredits: 12 * inputValues.count,
    }),
  });
  return { useAuthedService: () => getService };
});

const request = { inputValues: { count: 2 }, runs: 3, workflowId: 'wf-1' };

beforeEach(() => {
  mocks.availableCredits = 100;
  mocks.errors.length = 0;
  mocks.isEstimate = false;
  mocks.questions.length = 0;
});

it('states the share that every run together takes for the inputs about to be sent', async () => {
  const { result } = renderHook(() => useWorkflowRunQuestion());

  const answer = result.current(request);
  await waitFor(() => expect(mocks.questions).toHaveLength(1));
  expect(mocks.questions[0].message).toBe('large Teaser 72');

  mocks.questions[0].onConfirm();
  await expect(answer).resolves.toBe(true);
});

it('answers no when the question is dismissed', async () => {
  const { result } = renderHook(() => useWorkflowRunQuestion());

  const answer = result.current(request);
  await waitFor(() => expect(mocks.questions).toHaveLength(1));
  mocks.questions[0].onClose?.();

  await expect(answer).resolves.toBe(false);
});

it('answers no when the balance covers one run but not the batch', async () => {
  mocks.availableCredits = 71;
  const { result } = renderHook(() => useWorkflowRunQuestion());

  await expect(result.current(request)).resolves.toBe(false);
  expect(mocks.questions).toEqual([]);
  expect(mocks.errors[0]).toBe('insufficient Teaser');
});

it('labels an estimated price', async () => {
  mocks.isEstimate = true;
  const { result } = renderHook(() => useWorkflowRunQuestion());

  void result.current(request);
  await waitFor(() => expect(mocks.questions).toHaveLength(1));
  expect(mocks.questions[0].message).toBe('large Teaser 72 estimate');
});

it('still asks when only an estimate exceeds the balance', async () => {
  mocks.availableCredits = 71;
  mocks.isEstimate = true;
  const { result } = renderHook(() => useWorkflowRunQuestion());

  void result.current(request);
  await waitFor(() => expect(mocks.questions).toHaveLength(1));
  expect(mocks.questions[0].message).toBe('mayExceed Teaser estimate');
  expect(mocks.errors).toEqual([]);
});
