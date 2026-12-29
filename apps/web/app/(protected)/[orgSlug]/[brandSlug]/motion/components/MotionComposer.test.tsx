import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MotionControllerProps } from '@/features/motion/props/motion-workspace.props';
import MotionComposer from './MotionComposer';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const modelChoice = vi.hoisted(() => ({ isChoosing: false }));
vi.mock(
  '@genfeedai/contexts/user/use-is-choosing-models/use-is-choosing-models',
  () => ({ useIsChoosingModels: () => modelChoice.isChoosing }),
);

const requestQuote = vi.fn();

// Only what the bar reads for a failed revision; the settings popover that
// reads the rest stays closed.
const controller = {
  catalogModels: [],
  error: null,
  isBusy: false,
  isQuoteBlocked: false,
  mode: 'props',
  modeOptions: [{ label: 'Props', value: 'props' }],
  project: { id: 'project' },
  requestQuote,
  review: null,
  revision: { hasSource: true, status: 'failed' },
  text: '{}',
} as unknown as MotionControllerProps['controller'];

const newMotionController = {
  ...controller,
  modelKey: 'fixture-model',
  modelOptions: [{ label: 'Fixture model', value: 'fixture-model' }],
  project: null,
  revision: null,
  selectedModel: { inspectionCapability: 'unknown' },
} as unknown as MotionControllerProps['controller'];

describe('MotionComposer', () => {
  beforeEach(() => {
    modelChoice.isChoosing = false;
  });

  it('starts a motion graphic without asking for a model', () => {
    render(<MotionComposer controller={newMotionController} />);
    expect(screen.getByText('Props')).toBeInTheDocument();
    expect(screen.queryByText('Fixture model')).not.toBeInTheDocument();
  });

  it('offers the model to a person who picks models', () => {
    modelChoice.isChoosing = true;
    render(<MotionComposer controller={newMotionController} />);
    expect(screen.getByText('Fixture model')).toBeInTheDocument();
  });

  it('quotes an export and a retry of a failed revision from matching buttons', () => {
    render(<MotionComposer controller={controller} />);

    const exportQuote = screen.getByRole('button', {
      name: 'Review export quote',
    });
    const retryQuote = screen.getByRole('button', { name: /retry/i });
    expect(exportQuote).toHaveClass('normal-case');
    expect(retryQuote).toHaveClass('normal-case');

    fireEvent.click(exportQuote);
    expect(requestQuote).toHaveBeenLastCalledWith('export');
    fireEvent.click(retryQuote);
    expect(requestQuote).toHaveBeenLastCalledWith('retry');
  });
});
