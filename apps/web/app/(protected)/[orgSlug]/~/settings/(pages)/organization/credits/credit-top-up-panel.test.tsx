import { PAYG_CREDIT_PACKS } from '@genfeedai/pricing';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import CreditTopUpPanel from './credit-top-up-panel';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

describe('CreditTopUpPanel', () => {
  it('shows each amount as a price, never as a number of credits', () => {
    render(<CreditTopUpPanel isStartingCheckout={false} onSubmit={vi.fn()} />);

    for (const pack of PAYG_CREDIT_PACKS) {
      expect(
        screen.getByRole('radio', { name: pack.label }),
      ).toBeInTheDocument();
    }
    expect(
      screen.getByRole('radio', { name: 'Custom credit amount' }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: '$50' }));

    expect(screen.getByText('One-time payment of $50')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Add $50' })).toBeEnabled();
    expect(screen.queryByText(/\d credits/)).not.toBeInTheDocument();
  });

  describe('custom amount', () => {
    const amountField = () =>
      screen.getByLabelText('Custom credit top-up amount in dollars');

    function renderCustom() {
      render(
        <CreditTopUpPanel isStartingCheckout={false} onSubmit={vi.fn()} />,
      );
      fireEvent.click(
        screen.getByRole('radio', { name: 'Custom credit amount' }),
      );
    }

    it('shows the field and its allowed range only once Custom is picked', () => {
      render(
        <CreditTopUpPanel isStartingCheckout={false} onSubmit={vi.fn()} />,
      );

      expect(screen.queryByLabelText('Custom amount')).not.toBeInTheDocument();

      fireEvent.click(
        screen.getByRole('radio', { name: 'Custom credit amount' }),
      );

      expect(
        screen.getByText('Whole dollars from $10 to $10,000.'),
      ).toBeVisible();
    });

    it('shows the price for a valid amount in the summary and on the button', () => {
      renderCustom();
      fireEvent.change(amountField(), { target: { value: '25' } });

      expect(screen.getByText('One-time payment of $25')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Add $25' })).toBeEnabled();
    });

    it('asks for an amount while the custom field is empty', () => {
      renderCustom();

      expect(screen.getByText('Enter an amount to continue.')).toBeVisible();
      expect(
        screen.getByRole('button', { name: 'Add credits' }),
      ).toBeDisabled();
    });

    it('replaces the range hint with the error for an invalid amount', () => {
      renderCustom();
      fireEvent.change(amountField(), { target: { value: '12.5' } });

      expect(screen.getByText('Enter a whole-dollar amount.')).toBeVisible();
      expect(screen.queryByText(/Whole dollars from/)).not.toBeInTheDocument();
    });

    it('steps the amount by $10 and stays within the limits', () => {
      renderCustom();

      fireEvent.click(
        screen.getByRole('button', { name: 'Increase amount by $10' }),
      );
      expect(amountField()).toHaveValue('10');

      fireEvent.click(
        screen.getByRole('button', { name: 'Increase amount by $10' }),
      );
      expect(amountField()).toHaveValue('20');
      expect(
        screen.getByRole('button', { name: 'Decrease amount by $10' }),
      ).toBeEnabled();

      fireEvent.change(amountField(), { target: { value: '10' } });
      expect(
        screen.getByRole('button', { name: 'Decrease amount by $10' }),
      ).toBeDisabled();

      fireEvent.change(amountField(), { target: { value: '10000' } });
      expect(
        screen.getByRole('button', { name: 'Increase amount by $10' }),
      ).toBeDisabled();
    });

    it('accepts an amount typed with a thousands separator', () => {
      renderCustom();
      fireEvent.change(amountField(), { target: { value: '1,500' } });

      expect(screen.getByRole('button', { name: 'Add $1,500' })).toBeEnabled();
    });
  });
});
