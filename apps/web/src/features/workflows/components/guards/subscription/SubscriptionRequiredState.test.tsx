import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import SubscriptionRequiredState from './SubscriptionRequiredState';

describe('SubscriptionRequiredState', () => {
  it('announces the reason in the shared empty state, with a way to subscribe', () => {
    render(
      <SubscriptionRequiredState
        manageHref="/acme/~/settings/subscription"
        manageLabel="Manage subscription"
        message="An active subscription is required."
      />,
    );

    expect(screen.getByTestId('empty-state')).toContainElement(
      screen.getByRole('alert'),
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'An active subscription is required.',
    );
    expect(
      screen.getByRole('link', { name: 'Manage subscription' }),
    ).toHaveAttribute('href', '/acme/~/settings/subscription');
  });
});
