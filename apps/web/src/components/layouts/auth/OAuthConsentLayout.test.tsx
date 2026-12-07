// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import OAuthConsentLayout, {
  OAuthClientCard,
  OAuthConsentColumn,
  OAuthConsentColumns,
} from './OAuthConsentLayout';

vi.mock('@/components/layouts/auth/AuthFormLayout', () => ({
  default: ({
    children,
    description,
    isWide,
    logoSize,
    title,
  }: {
    children: ReactNode;
    description: string;
    isWide?: boolean;
    logoSize?: string;
    title: string;
  }) => (
    <div
      data-testid="auth-form-layout"
      data-logo-size={logoSize}
      data-wide={String(Boolean(isWide))}
    >
      <h1>{title}</h1>
      <p>{description}</p>
      {children}
    </div>
  ),
}));

describe('OAuthConsentLayout', () => {
  it('frames the content in the compact auth card with a footer note', () => {
    render(
      <OAuthConsentLayout
        description="Review access."
        footer="Revoke any time."
        title="Authorize access"
      >
        <p>Body</p>
      </OAuthConsentLayout>,
    );

    expect(screen.getByTestId('auth-form-layout')).toHaveAttribute(
      'data-logo-size',
      'compact',
    );
    expect(screen.getByTestId('auth-form-layout')).toHaveAttribute(
      'data-wide',
      'false',
    );
    expect(
      screen.getByRole('heading', { name: 'Authorize access' }),
    ).toBeVisible();
    expect(screen.getByText('Body')).toBeVisible();
    expect(screen.getByText('Revoke any time.')).toBeVisible();
  });

  it('widens the card and omits an empty footer', () => {
    render(
      <OAuthConsentLayout description="d" isWide title="t">
        <p>Body</p>
      </OAuthConsentLayout>,
    );

    expect(screen.getByTestId('auth-form-layout')).toHaveAttribute(
      'data-wide',
      'true',
    );
    expect(screen.queryByText('Revoke any time.')).not.toBeInTheDocument();
  });
});

describe('OAuthClientCard', () => {
  it('shows the label, name and where the result goes', () => {
    render(
      <OAuthClientCard
        detail="Returns to claude.ai"
        icon={<span data-testid="fallback-icon" />}
        label="Requesting client"
        name="Claude"
      />,
    );

    expect(screen.getByText('Requesting client')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Claude' })).toBeVisible();
    expect(screen.getByText('Returns to claude.ai')).toBeVisible();
    expect(screen.getByTestId('fallback-icon')).toBeInTheDocument();
  });
});

describe('OAuthConsentColumns', () => {
  it('puts the two columns in one grid that stacks on small screens', () => {
    render(
      <OAuthConsentColumns>
        <OAuthConsentColumn>
          <p>Who is asking</p>
        </OAuthConsentColumn>
        <OAuthConsentColumn>
          <p>The decision</p>
        </OAuthConsentColumn>
      </OAuthConsentColumns>,
    );

    const grid = screen.getByText('Who is asking').parentElement
      ?.parentElement as HTMLElement;

    expect(grid).toHaveClass('grid', 'md:grid-cols-2');
    expect(grid).toContainElement(screen.getByText('The decision'));
  });
});
