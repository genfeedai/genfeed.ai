import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import PostizAlternativeContent from './postiz-alternative-content';

vi.mock('@web-components/PageLayout', () => ({
  default: ({
    children,
    description,
    heroActions,
    title,
  }: {
    children: ReactNode;
    description: string;
    heroActions: ReactNode;
    title: string;
  }) => (
    <div>
      <h1>{title}</h1>
      <p>{description}</p>
      {heroActions}
      {children}
    </div>
  ),
}));

describe('PostizAlternativeContent', () => {
  it('puts the searched phrase in the H1', () => {
    render(<PostizAlternativeContent />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Postiz alternative' }),
    ).toBeInTheDocument();
  });

  it('compares the two tools in a table with a row per feature', () => {
    render(<PostizAlternativeContent />);

    expect(
      screen.getByRole('columnheader', { name: 'Postiz' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('rowheader', { name: 'MCP server' }),
    ).toBeInTheDocument();
  });

  it('says when to stay on Postiz and links the full comparison', () => {
    render(<PostizAlternativeContent />);

    expect(
      screen.getByRole('heading', { name: 'When to stay on Postiz' }),
    ).toBeInTheDocument();
    for (const link of screen.getAllByRole('link', {
      name: 'Genfeed vs Postiz',
    })) {
      expect(link).toHaveAttribute('href', '/vs/postiz');
    }
  });
});
