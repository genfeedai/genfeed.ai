import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Alert } from 'react-native';
import { expect, it, vi } from 'vitest';
import Login from '@/app/(public)/login';
import { useMobileAuth } from '@/contexts/auth-context';

it('leads with Apple and Google, and opens email on request', () => {
  const signInWithApple = vi.fn(async () => true);
  vi.mocked(useMobileAuth).mockReturnValue({
    ...useMobileAuth(),
    isLoaded: true,
    isSignedIn: false,
    signInWithApple,
  });
  render(<Login />);
  expect(screen.getByText('Continue with Google')).toBeTruthy();
  expect(screen.queryByLabelText('Password')).toBeNull();
  expect(screen.queryByRole('radio')).toBeNull();
  fireEvent.click(screen.getByText('Sign in with email'));
  expect(screen.getByLabelText('Password')).toBeTruthy();
  fireEvent.click(screen.getByText('Continue with Apple'));
  expect(signInWithApple).toHaveBeenCalledTimes(1);
});

it('says so when Apple sign-in fails', async () => {
  vi.mocked(useMobileAuth).mockReturnValue({
    ...useMobileAuth(),
    isLoaded: true,
    isSignedIn: false,
    signInWithApple: async () => {
      throw new Error('offline');
    },
  });
  render(<Login />);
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
  fireEvent.click(screen.getByText('Sign in with email'));
  for (const field of ['Email', 'Password'])
    expect(
      screen
        .getByLabelText(field)
        .closest('[data-scrolls-for-keyboard="true"]'),
    ).toBeTruthy();
});

it('signs in from the keyboard once both fields are filled', () => {
  const signInWithEmail = vi.fn(async () => {});
  vi.mocked(useMobileAuth).mockReturnValue({
    ...useMobileAuth(),
    isLoaded: true,
    isSignedIn: false,
    signInWithEmail,
  });
  render(<Login />);
  fireEvent.click(screen.getByText('Sign in with email'));
  const password = screen.getByLabelText('Password');
  fireEvent.change(password, { target: { value: 'secret' } });
  fireEvent.keyDown(password, { key: 'Enter' });
  expect(signInWithEmail).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Email'), {
    target: { value: 'a@b.co' },
  });
  fireEvent.keyDown(password, { key: 'Enter' });
  expect(signInWithEmail).toHaveBeenCalledWith({
    email: 'a@b.co',
    password: 'secret',
  });
});
