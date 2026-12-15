import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ForgotPasswordContent from './content';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

const authClientMocks = vi.hoisted(() => ({
  requestPasswordReset: vi.fn(),
}));

vi.mock('@genfeedai/auth-client', () => ({
  requestPasswordReset: authClientMocks.requestPasswordReset,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

vi.mock('@/components/layouts/auth/AuthFormLayout', () => ({
  default: ({
    children,
    description,
    logoSize,
    title,
  }: {
    children: React.ReactNode;
    description?: React.ReactNode;
    logoSize?: string;
    title?: string;
  }) => (
    <div data-logo-size={logoSize} data-testid="auth-form-layout">
      {title ? (
        <>
          <h1>{title}</h1>
          <p>{description}</p>
        </>
      ) : null}
      {children}
    </div>
  ),
}));

const getEmailInput = () => screen.getByRole('textbox', { name: /^Email/ });

describe('ForgotPasswordContent', () => {
  beforeEach(() => {
    authClientMocks.requestPasswordReset.mockReset();
    authClientMocks.requestPasswordReset.mockResolvedValue({});
    window.history.replaceState({}, '', '/forgot-password');
  });

  it('renders the reset request form', () => {
    render(<ForgotPasswordContent />);

    expect(screen.getByTestId('auth-form-layout')).toHaveAttribute(
      'data-logo-size',
      'compact',
    );
    expect(
      screen.getByRole('heading', { name: 'Reset your password' }),
    ).toBeInTheDocument();
    expect(getEmailInput()).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send link' })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute(
      'href',
      '/login/password',
    );
  });

  it('offers the saved email address for autofill', () => {
    render(<ForgotPasswordContent />);

    expect(screen.getByLabelText(/^Email/)).toHaveAttribute(
      'autocomplete',
      'email',
    );
  });

  it('requests a password reset with an absolute reset redirect', async () => {
    window.history.replaceState(
      {},
      '',
      '/forgot-password?callbackUrl=%2Foauth%2Fcli%3Fport%3D4321',
    );

    render(<ForgotPasswordContent />);

    fireEvent.change(getEmailInput(), {
      target: { value: 'user@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send link' }));

    await waitFor(() => {
      expect(authClientMocks.requestPasswordReset).toHaveBeenCalledWith({
        email: 'user@example.com',
        redirectTo: `${window.location.origin}/reset-password?callbackUrl=%2Foauth%2Fcli%3Fport%3D4321`,
      });
    });
    expect(await screen.findByText('Check your email')).toBeInTheDocument();
  });

  it('shows request errors without leaving the form', async () => {
    authClientMocks.requestPasswordReset.mockResolvedValue({
      error: { message: 'Too many reset attempts.' },
    });

    render(<ForgotPasswordContent />);

    fireEvent.change(getEmailInput(), {
      target: { value: 'user@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send link' }));

    expect(await screen.findByText('Too many reset attempts.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Send link' })).toBeEnabled();
  });

  it('returns to the email form when clicking Back after sending a reset link', async () => {
    render(<ForgotPasswordContent />);

    fireEvent.change(getEmailInput(), {
      target: { value: 'first@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send link' }));

    expect(await screen.findByText('Check your email')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Back to sign in' }),
    ).toHaveAttribute('href', '/login/password');

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));

    expect(
      screen.getByRole('heading', { name: 'Reset your password' }),
    ).toBeInTheDocument();
    expect(getEmailInput()).toHaveValue('first@example.com');

    fireEvent.change(getEmailInput(), {
      target: { value: 'second@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send link' }));

    await waitFor(() => {
      expect(authClientMocks.requestPasswordReset).toHaveBeenLastCalledWith({
        email: 'second@example.com',
        redirectTo: `${window.location.origin}/reset-password`,
      });
    });
    expect(await screen.findByText('Check your email')).toBeInTheDocument();
    expect(screen.getByText('second@example.com')).toBeInTheDocument();
  });
});
