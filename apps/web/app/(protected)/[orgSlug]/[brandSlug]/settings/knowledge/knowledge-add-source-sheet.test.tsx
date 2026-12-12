// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import KnowledgeAddSourceSheet from './knowledge-add-source-sheet';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@ui/primitives/select', () => ({
  Select: ({
    children,
    onValueChange,
  }: {
    children: ReactNode;
    onValueChange: (value: string) => void;
  }) => (
    <div>
      <button type="button" onClick={() => onValueChange('video')}>
        choose video
      </button>
      {children}
    </div>
  ),
  SelectContent: () => null,
  SelectItem: () => null,
  SelectTrigger: () => null,
  SelectValue: () => null,
}));

describe('KnowledgeAddSourceSheet', () => {
  it('describes the transcript switch with its hint', () => {
    render(
      <KnowledgeAddSourceSheet
        isOpen
        isSubmitting={false}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );
    const [chooseSourceType] = screen.getAllByRole('button', {
      name: 'choose video',
    });

    fireEvent.click(chooseSourceType);

    expect(
      screen.getByRole('switch', { name: 'generateTranscript' }),
    ).toHaveAccessibleDescription('generateTranscriptHint');
    expect(screen.getByText('inspirationHint')).toBeVisible();
  });
});
