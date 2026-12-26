import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { useWorkflowStore } from '@genfeedai/workflows/ui/stores';
import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudCreditsIndicator } from './CloudCreditsIndicator';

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
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@/../tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

const price = (totalCredits: number | null) => ({
  availableCredits: 40,
  hasInsufficientCredits: false,
  totalCredits,
});

const LARGE_30 = 'Uses about 30% of your remaining usage';
const LARGE_75 = 'Uses about 75% of your remaining usage';

const renderBadge = () =>
  render(<CloudCreditsIndicator />, {
    wrapper: queryClientWrapper(createTestQueryClient()),
  });

describe('CloudCreditsIndicator', () => {
  beforeEach(() => {
    mocks.service.getCreditsEstimate.mockReset();
    useWorkflowStore.setState({
      isDirty: false,
      nodes: [
        {
          data: { config: { actionId: 'imageGen', parameters: {} } },
          id: 'image',
          position: { x: 0, y: 0 },
          type: 'genfeedAction',
        },
      ] as never,
      workflowId: 'wf-1',
    });
  });

  it('shows the estimate and limit for a metered run even at low cost', async () => {
    mocks.service.getCreditsEstimate.mockResolvedValue({
      ...price(5),
      estimatedCredits: 5,
      maximumCredits: 5,
    });
    renderBadge();
    expect(
      await screen.findByText(
        'Estimated 5 credits. Maximum 5. Unused credits are returned.',
      ),
    ).toBeInTheDocument();
  });
  it('names the share of what is left for the saved workflow', async () => {
    mocks.service.getCreditsEstimate.mockResolvedValue(price(12));
    renderBadge();

    expect(await screen.findByText(LARGE_30)).toBeInTheDocument();
  });

  it('shows nothing for an ordinary price', async () => {
    mocks.service.getCreditsEstimate.mockResolvedValue(price(2));
    const { container } = renderBadge();

    await waitFor(() =>
      expect(mocks.service.getCreditsEstimate).toHaveBeenCalled(),
    );
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing when the price is not known', async () => {
    mocks.service.getCreditsEstimate.mockResolvedValue(price(null));
    const { container } = renderBadge();

    await waitFor(() =>
      expect(mocks.service.getCreditsEstimate).toHaveBeenCalled(),
    );
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
  });

  it('hides the price on a change and shows only the new one after a save', async () => {
    mocks.service.getCreditsEstimate.mockResolvedValue(price(12));
    renderBadge();
    await screen.findByText(LARGE_30);

    act(() => useWorkflowStore.setState({ isDirty: true }));
    expect(screen.queryByText(LARGE_30)).not.toBeInTheDocument();

    let resolvePrice = (_value: ReturnType<typeof price>) => {};
    mocks.service.getCreditsEstimate.mockReturnValue(
      new Promise((resolve) => {
        resolvePrice = resolve;
      }),
    );
    act(() => useWorkflowStore.setState({ isDirty: false }));
    expect(screen.queryByText(LARGE_30)).not.toBeInTheDocument();

    await waitFor(() =>
      expect(mocks.service.getCreditsEstimate).toHaveBeenCalledTimes(2),
    );
    await act(async () => resolvePrice(price(30)));
    expect(await screen.findByText(LARGE_75)).toBeInTheDocument();
  });

  it('cancels a price still loading when the workflow changes', async () => {
    let request: { signal?: AbortSignal } | undefined;
    mocks.service.getCreditsEstimate.mockImplementation(
      (_workflowId: string, options?: { signal?: AbortSignal }) => {
        request = options;
        return new Promise(() => {});
      },
    );
    renderBadge();
    await waitFor(() => expect(request?.signal?.aborted).toBe(false));

    act(() => useWorkflowStore.setState({ isDirty: true }));

    expect(request?.signal?.aborted).toBe(true);
  });

  it('drops a price still loading from before the save', async () => {
    let resolveOldPrice = (_value: ReturnType<typeof price>) => {};
    mocks.service.getCreditsEstimate.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveOldPrice = resolve;
      }),
    );
    mocks.service.getCreditsEstimate.mockResolvedValue(price(30));
    renderBadge();
    await waitFor(() =>
      expect(mocks.service.getCreditsEstimate).toHaveBeenCalledTimes(1),
    );

    act(() => useWorkflowStore.setState({ isDirty: true }));
    act(() => useWorkflowStore.setState({ isDirty: false }));
    await act(async () => resolveOldPrice(price(12)));

    expect(await screen.findByText(LARGE_75)).toBeInTheDocument();
    expect(screen.queryByText(LARGE_30)).not.toBeInTheDocument();
  });
});
