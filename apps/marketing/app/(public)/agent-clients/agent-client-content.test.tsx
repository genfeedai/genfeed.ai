import { getAgentClientChannels } from '@data/agent-client-channels.data';
import { getAgentClient } from '@data/agent-clients.data';
import { render, screen } from '@testing-library/react';
import type { ImgHTMLAttributes, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import AgentClientContent from './agent-client-content';

vi.mock('next/image', () => ({
  default: ({
    fill: _fill,
    preload: _preload,
    ...props
  }: ImgHTMLAttributes<HTMLImageElement> & {
    fill?: boolean;
    preload?: boolean;
  }) => <span aria-label={props.alt ?? ''} role="img" />,
}));

vi.mock('@web-components/PageLayout', () => ({
  default: ({
    children,
    description,
    locale = 'en',
    title,
  }: {
    children: ReactNode;
    description: string;
    locale?: string;
    title: string;
  }) => (
    <div data-layout-locale={locale}>
      <h1>{title}</h1>
      <p>{description}</p>
      {children}
    </div>
  ),
}));

const CHANNELS = getAgentClientChannels();

describe('AgentClientContent in other languages', () => {
  it('reads in French and links the agents that exist in French', () => {
    const { container } = render(
      <AgentClientContent
        channels={CHANNELS}
        client={getAgentClient('claude-code', 'fr')}
        locale="fr"
      />,
    );

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'Genfeed pour Claude Code',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        name: 'Votre espace de création, dans Claude Code',
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Cursor' })).toHaveAttribute(
      'href',
      '/fr/cursor',
    );
    expect(
      screen.getByRole('link', { name: 'Voir les tarifs' }),
    ).toHaveAttribute('href', '/fr/pricing');
    expect(container.querySelector('[data-layout-locale="fr"]')).not.toBeNull();
    expect(screen.queryByText('Advanced: manual MCP configuration')).toBeNull();
  });

  it('keeps the English page as it was', () => {
    render(
      <AgentClientContent
        channels={CHANNELS}
        client={getAgentClient('cursor')}
      />,
    );

    expect(
      screen.getByRole('heading', { level: 1, name: 'Genfeed for Cursor' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View pricing' })).toHaveAttribute(
      'href',
      '/pricing',
    );
    expect(screen.getByRole('link', { name: 'Claude' })).toHaveAttribute(
      'href',
      '/claude',
    );
  });

  it('links a channel page to the English page, which has no translation', () => {
    render(
      <AgentClientContent
        channels={CHANNELS}
        client={getAgentClient('claude', 'de')}
        locale="de"
      />,
    );

    const first = CHANNELS[0];
    expect(screen.getByRole('link', { name: first?.name })).toHaveAttribute(
      'href',
      `/claude/${first?.slug}`,
    );
  });
});
