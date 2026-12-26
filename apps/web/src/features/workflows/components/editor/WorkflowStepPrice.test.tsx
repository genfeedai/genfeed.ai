import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { useWorkflowStore } from '@genfeedai/workflows/ui/stores';
import { act, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import workflows from '@/../messages/en/pages/workflows.json';
import ui from '@/../messages/en/ui.json';
import { WorkflowStepPrice } from './WorkflowStepPrice';

const mocks = vi.hoisted(() => ({
  service: { getCreditsEstimate: vi.fn() },
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => mocks.service,
}));

const STEP_CREDITS: Record<string, number | null> = {
  free: 0,
  fraction: 0.44,
  motion: 12,
  single: 1,
  unknown: null,
};

const renderPrice = (nodeId: string) =>
  render(
    <NextIntlClientProvider locale="en" messages={{ pages: { workflows }, ui }}>
      <WorkflowStepPrice nodeId={nodeId} />
    </NextIntlClientProvider>,
    { wrapper: queryClientWrapper(createTestQueryClient()) },
  );

describe('WorkflowStepPrice', () => {
  beforeEach(() => {
    mocks.service.getCreditsEstimate.mockReset();
    mocks.service.getCreditsEstimate.mockImplementation(
      async (_workflowId: string, options?: { nodeIds?: string[] }) => ({
        availableCredits: 100,
        hasInsufficientCredits: false,
        totalCredits:
          options?.nodeIds?.length === 1
            ? STEP_CREDITS[options.nodeIds[0]]
            : 999,
      }),
    );
    useWorkflowStore.setState({ isDirty: false, workflowId: 'wf-1' });
  });

  it('shows the estimate and maximum before running one metered step', async () => {
    mocks.service.getCreditsEstimate.mockResolvedValueOnce({
      totalCredits: 12,
      estimatedCredits: 12,
      maximumCredits: 12,
    });
    renderPrice('motion');
    expect(
      await screen.findByText(
        'Estimated 12 credits. Maximum 12. Unused credits are returned.',
      ),
    ).toBeInTheDocument();
  });
  it.each([
    ['motion', '12 credits'],
    ['single', '1 credit'],
    ['fraction', '0.4 credits'],
    ['free', 'Free'],
  ])('shows what the %s step costs alone', async (nodeId, label) => {
    renderPrice(nodeId);

    expect(await screen.findByText(label)).toBeInTheDocument();
  });

  it('shows nothing when the price is not known', async () => {
    const { container } = renderPrice('unknown');

    await waitFor(() =>
      expect(mocks.service.getCreditsEstimate).toHaveBeenCalled(),
    );
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
  });

  it('hides an old price while there are unsaved changes', async () => {
    renderPrice('motion');
    await screen.findByText('12 credits');

    act(() => useWorkflowStore.setState({ isDirty: true }));
    expect(screen.queryByText('12 credits')).not.toBeInTheDocument();

    STEP_CREDITS.motion = 20;
    act(() => useWorkflowStore.setState({ isDirty: false }));
    expect(await screen.findByText('20 credits')).toBeInTheDocument();
    STEP_CREDITS.motion = 12;
  });
});
