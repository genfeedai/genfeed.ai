import { getAppSignUpUrl, SIGN_UP_LABEL } from '@data/app-links';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ButtonRequestAccess from './ButtonRequestAccess';

describe('ButtonRequestAccess', () => {
  it.each([undefined, 'Join Alpha'])(
    'opens sign-up, never the booking page (label: %s)',
    (label) => {
      render(<ButtonRequestAccess label={label} />);

      expect(
        screen.getByRole('link', { name: label ?? SIGN_UP_LABEL }),
      ).toHaveAttribute('href', getAppSignUpUrl());
    },
  );

  it('uses the canonical marketing bridge for signup clicks', () => {
    const listener = vi.fn();
    window.addEventListener('genfeed:marketing:button-click', listener);

    render(<ButtonRequestAccess />);

    fireEvent.click(screen.getByRole('link', { name: SIGN_UP_LABEL }));

    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: {
          trackingData: {
            action: 'start_signup_cta',
            label: SIGN_UP_LABEL,
          },
          trackingName: 'signup_cta_click',
        },
      }),
    );

    window.removeEventListener('genfeed:marketing:button-click', listener);
  });
});
