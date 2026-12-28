import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@ui/primitives/tooltip';
import PromptBarVoiceControl from '@ui/prompt-bars/components/toolbar/PromptBarVoiceControl';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

describe('PromptBarVoiceControl', () => {
  it('says the price before a recording starts', async () => {
    render(
      <TooltipProvider delayDuration={0}>
        <PromptBarVoiceControl
          isListening={false}
          isTranscribing={false}
          onStartListening={vi.fn()}
          onStopListening={vi.fn()}
        />
      </TooltipProvider>,
    );

    await userEvent.hover(
      screen.getByRole('button', { name: 'Start voice input' }),
    );

    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Voice input: 1 credit per 30 seconds, up to 30 minutes',
    );
  });
});
