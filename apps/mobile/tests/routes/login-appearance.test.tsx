import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Alert } from 'react-native';
import { expect, it, vi } from 'vitest';
import Login from '@/app/(public)/login';
import { useMobileAuth } from '@/contexts/auth-context';

it('offers Google without a native client ID and keeps appearance in Settings', () => {
  render(<Login />);
  expect(screen.getByText('Continue with Google')).toBeTruthy();
  expect(screen.queryByRole('radio')).toBeNull();
  expect(screen.getByText('Sign In')).toBeTruthy();
});

it('offers Apple first on iPhone and says so when it fails', async () => {
  vi.mocked(useMobileAuth).mockReturnValue({
    ...useMobileAuth(),
    isLoaded: true,
    isSignedIn: false,
    signInWithApple: async () => {
      throw new Error('offline');
    },
  });
  render(<Login />);
  expect(
    screen
      .getAllByRole('button')
      .map((button) => button.textContent)
      .filter((label) => label?.startsWith('Continue with')),
  ).toEqual(['Continue with Apple', 'Continue with Google']);
  fireEvent.click(screen.getByText('Continue with Apple'));
  await waitFor(() =>
    expect(vi.mocked(Alert.alert).mock.calls.at(-1)?.[0]).toBe(
      'Apple sign-in failed',
    ),
  );
});

it('makes the privacy policy and terms available before login', () => {
  render(<Login />);
  expect(screen.getByRole('link', { name: 'Privacy Policy' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Terms of Service' })).toBeTruthy();
});

it('lets the form scroll while the keyboard covers the password field', () => {
  render(<Login />);
  for (const field of ['Enter your email', 'Enter your password'])
    expect(
      screen
        .getByPlaceholderText(field)
        .closest('[data-scrolls-for-keyboard="true"]'),
    ).toBeTruthy();
});
