import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import ModelStrengthsField from '@/components/modals/models/ModelStrengthsField';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

describe('ModelStrengthsField', () => {
  it('offers every strength and checks the ones the model has', () => {
    render(
      <ModelStrengthsField
        selected={['portrait', 'product']}
        onToggle={vi.fn()}
      />,
    );

    expect(screen.getAllByRole('checkbox')).toHaveLength(7);
    expect(
      screen.getByRole('checkbox', { name: 'options.portrait' }),
    ).toBeChecked();
    expect(
      screen.getByRole('checkbox', { name: 'options.landscape' }),
    ).not.toBeChecked();
  });

  it('reports the strength that was toggled and its new state', () => {
    const onToggle = vi.fn();
    render(<ModelStrengthsField selected={['portrait']} onToggle={onToggle} />);

    fireEvent.click(
      screen.getByRole('checkbox', { name: 'options.cinematic' }),
    );
    expect(onToggle).toHaveBeenCalledWith('cinematic', true);

    fireEvent.click(screen.getByRole('checkbox', { name: 'options.portrait' }));
    expect(onToggle).toHaveBeenCalledWith('portrait', false);
  });
});
