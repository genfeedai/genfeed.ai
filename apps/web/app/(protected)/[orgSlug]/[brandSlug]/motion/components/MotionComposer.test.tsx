import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MotionControllerProps } from '@/features/motion/props/motion-workspace.props';
import MotionComposer from './MotionComposer';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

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

describe('MotionComposer', () => {
  it('quotes an export and a retry of a failed revision from matching buttons', () => {
    render(<MotionComposer controller={controller} />);

    const exportQuote = screen.getByRole('button', {
      name: 'Review export quote',
    });
    const retryQuote = screen.getByRole('button', { name: /retry/i });
    expect(exportQuote).toHaveClass('capitalize');
    expect(retryQuote).toHaveClass('capitalize');

    fireEvent.click(exportQuote);
    expect(requestQuote).toHaveBeenLastCalledWith('export');
    fireEvent.click(retryQuote);
    expect(requestQuote).toHaveBeenLastCalledWith('retry');
  });
});
