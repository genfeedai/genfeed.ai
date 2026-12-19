import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import Login from '@/app/(public)/login';

it('offers Google without a native client ID and keeps appearance in Settings', () => {
  render(<Login />);
  expect(screen.getByText('Continue with Google')).toBeTruthy();
  expect(screen.queryByRole('radio')).toBeNull();
  expect(screen.getByText('Sign In')).toBeTruthy();
});

it('makes the privacy policy and terms available before login', () => {
  render(<Login />);
  expect(screen.getByRole('link', { name: 'Privacy Policy' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Terms of Service' })).toBeTruthy();
});
