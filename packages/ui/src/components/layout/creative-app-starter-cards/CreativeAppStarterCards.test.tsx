import { fireEvent, render, screen } from '@testing-library/react';
import CreativeAppStarterCards from '@ui/layout/creative-app-starter-cards/CreativeAppStarterCards';
import { describe, expect, it, vi } from 'vitest';

const SUGGESTIONS = [
  { description: 'A', id: 'one', label: 'One', prompt: 'first' },
  { description: 'B', id: 'two', label: 'Two', prompt: 'second' },
  { description: 'C', id: 'three', label: 'Three', prompt: 'third' },
];

describe('CreativeAppStarterCards', () => {
  it('stacks the starters in one column on a phone and three in a wide pane', () => {
    render(
      <CreativeAppStarterCards onSelect={vi.fn()} suggestions={SUGGESTIONS} />,
    );

    const row = screen.getByRole('toolbar', { name: 'Prompt suggestions' });
    expect(row).toHaveClass('grid-cols-1', '@lg:grid-cols-3');
    expect(row).not.toHaveClass('grid-cols-3');
    expect(screen.getAllByRole('button')).toHaveLength(3);
  });

  it('hands the clicked starter to the app', () => {
    const onSelect = vi.fn();
    render(
      <CreativeAppStarterCards onSelect={onSelect} suggestions={SUGGESTIONS} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Two' }));

    expect(onSelect).toHaveBeenCalledWith(SUGGESTIONS[1]);
  });

  it('shows a notice above the cards', () => {
    render(
      <CreativeAppStarterCards
        notice={<p>Approve the brand kit first.</p>}
        onSelect={vi.fn()}
        suggestions={SUGGESTIONS}
      />,
    );

    expect(screen.getByText('Approve the brand kit first.')).toBeVisible();
  });
});
