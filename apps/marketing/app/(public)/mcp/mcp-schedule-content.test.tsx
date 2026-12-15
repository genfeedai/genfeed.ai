import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import McpScheduleContent from './mcp-schedule-content';

vi.mock('@web-components/PageLayout', () => ({
  default: ({
    children,
    description,
    heroActions,
    heroVisual,
    title,
  }: {
    children: ReactNode;
    description: string;
    heroActions: ReactNode;
    heroVisual: ReactNode;
    title: string;
  }) => (
    <div>
      <h1>{title}</h1>
      <p>{description}</p>
      {heroActions}
      {heroVisual}
      {children}
    </div>
  ),
}));

describe('McpScheduleContent', () => {
  it('puts the searched phrase in the H1 and the steps under an H2', () => {
    render(<McpScheduleContent />);

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'Schedule social posts with MCP',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        level: 2,
        name: 'How an agent schedules a post',
      }),
    ).toBeInTheDocument();
  });

  it('links to every supported channel page and to the Postiz alternative page', () => {
    render(<McpScheduleContent />);

    expect(
      screen.getByRole('link', { name: 'LinkedIn MCP server' }),
    ).toHaveAttribute('href', '/mcp/linkedin');
    expect(
      screen.getByRole('link', { name: 'Postiz alternative' }),
    ).toHaveAttribute('href', '/vs/postiz-alternative');
  });

  it('says who confirms a post and how to require approval in Genfeed', () => {
    render(<McpScheduleContent />);

    expect(
      screen.getByText(
        /turn on “A person must approve every post” for the brand when/,
      ),
    ).toBeInTheDocument();
  });
});
