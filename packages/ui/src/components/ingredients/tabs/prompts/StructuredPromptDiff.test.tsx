import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import StructuredPromptDiff from '@ui/ingredients/tabs/prompts/StructuredPromptDiff';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import messages from '../../../../../../../apps/web/messages/en/ui.json';

function EnglishMessages({ children }: { children: ReactNode }) {
  return (
    <NextIntlClientProvider locale="en" messages={{ ui: messages }}>
      {children}
    </NextIntlClientProvider>
  );
}

describe('StructuredPromptDiff', () => {
  it('shows changed, added, and removed slots and toggles unchanged slots on demand', async () => {
    const user = userEvent.setup();

    render(
      <StructuredPromptDiff
        after={{
          assetType: 'image',
          camera: 'Close-up',
          lighting: 'Golden hour',
          subject: 'Product bottle',
        }}
        before={{
          assetType: 'image',
          lighting: 'Overcast daylight',
          scene: 'Marble desk',
          subject: 'Product bottle',
        }}
      />,
      { wrapper: EnglishMessages },
    );

    expect(screen.getByText('LIGHTING')).toBeInTheDocument();
    expect(screen.getByText('Overcast daylight')).toBeInTheDocument();
    expect(screen.getByText('Golden hour')).toBeInTheDocument();
    expect(screen.getByText('CAMERA')).toBeInTheDocument();
    expect(screen.getByText('SCENE')).toBeInTheDocument();
    expect(screen.queryByText('SUBJECT')).not.toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: 'Show 1 unchanged slot' }),
    );
    expect(screen.getByText('SUBJECT')).toBeInTheDocument();
    expect(screen.getByText('Product bottle')).toBeInTheDocument();
  });

  it('shows an empty message when all slots match', () => {
    render(
      <StructuredPromptDiff
        after={{ assetType: 'image', subject: 'Product bottle' }}
        before={{ assetType: 'image', subject: 'Product bottle' }}
      />,
      { wrapper: EnglishMessages },
    );

    expect(screen.getByText('All prompt slots match.')).toBeInTheDocument();
  });
});
