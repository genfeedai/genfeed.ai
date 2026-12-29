import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import AuthFormLayout from '@/components/layouts/auth/AuthFormLayout';

vi.mock('next/image', () => ({
  default: ({
    src,
    alt,
    blurDataURL: _blurDataURL,
    fill: _fill,
    priority: _priority,
    ...props
  }: Record<string, unknown>) => (
    <picture>
      <img src={src as string} alt={alt as string} {...props} />
    </picture>
  ),
}));

vi.mock('@genfeedai/hooks/ui/use-theme-logo/use-theme-logo', () => ({
  useThemeLogo: () => '/mock-logo.png',
}));

vi.mock('@genfeedai/services/core/environment.service', () => ({
  EnvironmentService: {
    LOGO_ALT: 'Test Logo',
  },
}));

describe('AuthFormLayout', () => {
  it('should render children', () => {
    render(
      <AuthFormLayout>
        <div data-testid="child">Child Content</div>
      </AuthFormLayout>,
    );
    expect(screen.getByTestId('child')).toBeInTheDocument();
    expect(screen.getByText('Child Content')).toBeInTheDocument();
  });

  it('should render the logo', () => {
    render(
      <AuthFormLayout>
        <div>Content</div>
      </AuthFormLayout>,
    );
    const logo = screen.getByRole('img');
    expect(logo).toBeInTheDocument();
    expect(logo).toHaveAttribute('alt', 'Test Logo');
  });

  it('should apply correct layout styles', () => {
    const { container } = render(
      <AuthFormLayout>
        <div>Content</div>
      </AuthFormLayout>,
    );
    const rootElement = container.firstChild as HTMLElement;

    expect(rootElement).toHaveClass('min-h-screen');
    expect(rootElement).toHaveClass('flex');
    expect(rootElement).toHaveClass('flex-col');
    expect(rootElement).toHaveClass('justify-center');
    expect(rootElement).toHaveClass('items-center');
    // Keeps forms and text off the screen edge on a phone.
    expect(rootElement).toHaveClass('px-4');
  });

  it('should render logo from mocked hook', () => {
    render(
      <AuthFormLayout>
        <div>Content</div>
      </AuthFormLayout>,
    );

    const logo = screen.getByRole('img');
    expect(logo).toHaveAttribute('src', '/mock-logo.png');
  });

  it('should support compact logo sizing', () => {
    render(
      <AuthFormLayout logoSize="compact">
        <div>Content</div>
      </AuthFormLayout>,
    );

    const logo = screen.getByRole('img');
    expect(logo).toHaveAttribute('width', '56');
    expect(logo).toHaveAttribute('height', '56');
    expect(logo).toHaveClass('mb-8');
  });

  it('should align a compact heading beside the logo', () => {
    render(
      <AuthFormLayout
        description="Sign in to Genfeed"
        logoSize="compact"
        title="Welcome back"
      >
        <div>Content</div>
      </AuthFormLayout>,
    );

    const heading = screen.getByRole('heading', { name: 'Welcome back' });
    const header = heading.parentElement?.parentElement as HTMLElement;
    const logo = screen.getByRole('img');

    expect(header).toContainElement(logo);
    expect(header).toHaveClass('flex');
    expect(header).toHaveClass('items-center');
    expect(logo).not.toHaveClass('mb-8');
    expect(screen.getByText('Sign in to Genfeed')).toBeInTheDocument();
  });

  it('should render the description full width below a heading icon row', () => {
    render(
      <AuthFormLayout
        description={<p>We sent a link to you@example.com</p>}
        headingIcon={<span data-testid="icon" />}
        logoSize="compact"
        title="Check your email"
      >
        <div>Content</div>
      </AuthFormLayout>,
    );

    const heading = screen.getByRole('heading', { name: 'Check your email' });
    const row = heading.parentElement?.parentElement as HTMLElement;
    const description = screen.getByText('We sent a link to you@example.com');

    expect(row).toContainElement(screen.getByTestId('icon'));
    expect(row).not.toContainElement(description);
    expect(row.parentElement).toContainElement(description);
  });

  it('should wrap compact auth forms in an elevated card', () => {
    render(
      <AuthFormLayout logoSize="compact">
        <div data-testid="child">Content</div>
      </AuthFormLayout>,
    );

    const card = screen
      .getByTestId('child')
      .closest('[data-card-index]') as HTMLElement;
    expect(card).toHaveClass('bg-card');
    expect(card).toHaveClass('rounded-card');
    expect(card).toHaveClass('shadow-border');
  });

  it('should render the aside beside the form and keep the compact card below lg when provided', () => {
    render(
      <AuthFormLayout
        aside={<div data-testid="aside">Showcase</div>}
        description="Sign in"
        logoSize="compact"
        title="Welcome back"
      >
        <div data-testid="child">Child Content</div>
      </AuthFormLayout>,
    );

    expect(screen.getByTestId('child')).toBeInTheDocument();
    expect(screen.getByTestId('aside').closest('aside')).toHaveClass('hidden');
    const card = screen
      .getByTestId('child')
      .closest('[data-card-index]') as HTMLElement;
    expect(card).toHaveClass('bg-card');
    expect(card).toHaveClass('lg:bg-transparent');
    expect(card).toHaveClass('lg:shadow-none');
    expect(
      screen.getByRole('heading', { name: 'Welcome back' }),
    ).toBeInTheDocument();
  });
});
