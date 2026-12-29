import { AgentGenerationQuoteUnavailableReason } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Button } from '@ui/primitives/button';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import StudioGenerationSummary from '@/features/studio/playground/components/StudioGenerationSummary';

vi.mock('@genfeedai/config/license', () => ({
  shouldShowCreditsNav: () => true,
}));
vi.mock('@/hooks/data/billing/use-topbar-balances/use-topbar-balances', () => ({
  useTopbarBalances: () => ({
    genfeedBalance: 5397,
    isLoaded: true,
    isLoading: false,
  }),
}));
vi.mock(
  '@/hooks/ui/use-desktop-runtime-context/use-desktop-runtime-context',
  () => ({
    useDesktopRuntimeContext: () => ({ status: 'web', context: null }),
  }),
);
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const LARGE_JOB = 'Uses about 50% of your remaining usage';

describe('Studio submit tooltip', () => {
  beforeEach(() => vi.useRealTimers());

  it('says what share of the remaining usage a large job takes, never a credit number', async () => {
    const user = userEvent.setup();
    render(
      <StudioGenerationSummary
        label="Generate"
        type="image"
        estimate={{ status: 'estimated', credits: 2700 }}
      >
        <Button withWrapper={false}>Generate</Button>
      </StudioGenerationSummary>,
    );
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(screen.queryByText(LARGE_JOB)).not.toBeInTheDocument();
    await user.tab();
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip).toHaveTextContent(LARGE_JOB);
    expect(tooltip).not.toHaveTextContent(/2,?700|5,?397|credit/i);
    expect(screen.getByRole('button', { name: 'Generate' })).toHaveAttribute(
      'aria-describedby',
      tooltip.id,
    );
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('shows the same note when the submit button is hovered', async () => {
    render(
      <StudioGenerationSummary
        label="Generate"
        type="image"
        estimate={{ status: 'estimated', credits: 2700 }}
      >
        <Button withWrapper={false}>Generate</Button>
      </StudioGenerationSummary>,
    );
    fireEvent.pointerMove(screen.getByRole('button', { name: 'Generate' }), {
      pointerType: 'mouse',
    });
    expect(await screen.findByRole('tooltip')).toHaveTextContent(LARGE_JOB);
  });

  it('keeps a blocked submit focusable and says nothing about a pending estimate', async () => {
    const user = userEvent.setup();
    render(
      <StudioGenerationSummary
        label="Generate"
        type="image"
        estimate={{ status: 'loading', credits: null }}
      >
        <Button aria-disabled withWrapper={false}>
          Generate
        </Button>
      </StudioGenerationSummary>,
    );
    await user.tab();
    expect(screen.getByRole('button', { name: 'Generate' })).toHaveFocus();
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Generate');
    expect(
      screen.getByTestId('studio-generation-summary'),
    ).toBeEmptyDOMElement();
  });

  it('adds nothing for an ordinary job', async () => {
    const user = userEvent.setup();
    render(
      <StudioGenerationSummary
        label="Generate"
        type="image"
        estimate={{ status: 'estimated', credits: 12 }}
      >
        <Button withWrapper={false}>Generate</Button>
      </StudioGenerationSummary>,
    );
    await user.tab();
    await screen.findByRole('tooltip');
    expect(
      screen.getByTestId('studio-generation-summary'),
    ).toBeEmptyDOMElement();
  });

  it('explains why a job cannot be priced', async () => {
    const user = userEvent.setup();
    render(
      <StudioGenerationSummary
        label="Generate"
        type="image"
        estimate={{
          status: 'unavailable',
          credits: null,
          unavailableReason:
            AgentGenerationQuoteUnavailableReason.PRICING_UNRESOLVED,
        }}
      >
        <Button withWrapper={false}>Generate</Button>
      </StudioGenerationSummary>,
    );
    await user.tab();
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'This model has no confirmed price yet.',
    );
  });

  it('allows hovering the wrapper while a generation is busy', async () => {
    render(
      <StudioGenerationSummary
        label="Generate"
        type="image"
        isDisabled
        estimate={{ status: 'estimated', credits: 2700 }}
      >
        <Button isDisabled withWrapper={false}>
          Generate
        </Button>
      </StudioGenerationSummary>,
    );
    expect(screen.getByRole('button', { name: 'Generate' })).toBeDisabled();
    fireEvent.pointerMove(screen.getByRole('group', { name: 'Generate' }), {
      pointerType: 'mouse',
    });
    expect(await screen.findByRole('tooltip')).toHaveTextContent(LARGE_JOB);
  });

  it('focuses the busy summary from the keyboard and shows the note', async () => {
    const user = userEvent.setup();
    render(
      <StudioGenerationSummary
        label="Generate"
        type="image"
        isDisabled
        estimate={{ status: 'estimated', credits: 2700 }}
      >
        <Button isDisabled withWrapper={false}>
          Generate
        </Button>
      </StudioGenerationSummary>,
    );
    const submit = screen.getByRole('button', { name: 'Generate' });
    expect(submit).toBeDisabled();
    await user.tab();
    expect(screen.getByRole('group', { name: 'Generate' })).toHaveFocus();
    expect(submit).toBeDisabled();
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip).toHaveTextContent(LARGE_JOB);
    expect(tooltip).not.toHaveTextContent(/2,?700|5,?397|credit/i);
  });

  it('tells the owner when the quote opens so it can refresh the retry credit-back', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(
      <StudioGenerationSummary
        label="Generate"
        onOpen={onOpen}
        type="image"
        estimate={{ status: 'estimated', credits: 2700 }}
      >
        <Button withWrapper={false}>Generate</Button>
      </StudioGenerationSummary>,
    );
    expect(onOpen).not.toHaveBeenCalled();

    await user.tab();
    await screen.findByRole('tooltip');

    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('shows the retry credit-back only when a retry earns some', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <StudioGenerationSummary
        label="Generate"
        type="image"
        estimate={{ status: 'estimated', credits: 40 }}
        retryCreditBackCredits={10}
      >
        <Button withWrapper={false}>Generate</Button>
      </StudioGenerationSummary>,
    );
    await user.tab();
    expect(
      await screen.findByTestId('studio-retry-credit-back'),
    ).toHaveTextContent('Retry: 25% back');

    rerender(
      <StudioGenerationSummary
        label="Generate"
        type="image"
        estimate={{ status: 'estimated', credits: 40 }}
        retryCreditBackCredits={0}
      >
        <Button withWrapper={false}>Generate</Button>
      </StudioGenerationSummary>,
    );
    expect(
      screen.queryByTestId('studio-retry-credit-back'),
    ).not.toBeInTheDocument();
  });
});
