import { fireEvent, render, screen } from '@testing-library/react';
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
