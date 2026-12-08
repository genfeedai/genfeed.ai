import { ClipboardService } from '@genfeedai/services/core/clipboard.service';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import StructuredPromptBlocks from '@ui/ingredients/tabs/prompts/StructuredPromptBlocks';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../../apps/web/messages/en/ui.json';

function EnglishMessages({ children }: { children: ReactNode }) {
  return (
    <NextIntlClientProvider locale="en" messages={{ ui: messages }}>
      {children}
    </NextIntlClientProvider>
  );
}

describe('StructuredPromptBlocks', () => {
  it('renders category blocks with provenance badges and collapses the wire prompt by default', async () => {
    const user = userEvent.setup();
    const onEditSlots = vi.fn();

    render(
      <StructuredPromptBlocks
        onEditSlots={onEditSlots}
        slotProvenance={{
          camera: 'user',
          lighting: 'brand',
          subject: 'enhanced',
        }}
        structuredPrompt={{
          assetType: 'image',
          avoid: ['watermarks'],
          camera: 'Close-up',
          intent: 'Founder launch portrait',
          lighting: 'Golden hour sunlight',
          subject: 'Founder with espresso cup',
        }}
        wirePrompt="Founder with espresso cup. Close-up. Golden hour sunlight."
      />,
      { wrapper: EnglishMessages },
    );

    expect(screen.getByText('INTENT')).toBeInTheDocument();
    expect(screen.getByText('Founder launch portrait')).toBeInTheDocument();
    expect(screen.getByText('SUBJECT')).toBeInTheDocument();
    expect(screen.getByText('CAMERA')).toBeInTheDocument();
    expect(screen.getByText('You')).toBeInTheDocument();
    expect(screen.getByText('Brand')).toBeInTheDocument();
    expect(screen.getByText('Enhanced')).toBeInTheDocument();

    expect(
      screen.queryByTestId('structured-prompt-wire-text'),
    ).not.toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: 'Exact prompt sent to model' }),
    );
    expect(screen.getByTestId('structured-prompt-wire-text')).toHaveTextContent(
      'Founder with espresso cup. Close-up. Golden hour sunlight.',
    );

    await user.click(screen.getByRole('button', { name: 'Edit slots' }));
    expect(onEditSlots).toHaveBeenCalledTimes(1);
  });

  it('copies the formatted block text to clipboard', async () => {
    const user = userEvent.setup();
    const copySpy = vi
      .spyOn(ClipboardService.getInstance(), 'copyToClipboard')
      .mockResolvedValue(true);

    render(
      <StructuredPromptBlocks
        structuredPrompt={{
          assetType: 'voice',
          delivery: 'Warm, calm',
          isVerbatim: true,
          script: 'Hello everyone.',
        }}
      />,
      { wrapper: EnglishMessages },
    );

    await user.click(screen.getByRole('button', { name: 'Copy formatted' }));
    expect(copySpy).toHaveBeenCalledWith(
      'MODE\nVerbatim\n\nSCRIPT\nHello everyone.\n\nDELIVERY\nWarm, calm',
    );
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    copySpy.mockRestore();
  });
});
