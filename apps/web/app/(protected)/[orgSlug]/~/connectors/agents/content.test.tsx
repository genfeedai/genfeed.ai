import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ConnectorsAgentsContent from './content';

const navigation = vi.hoisted(() => ({
  pathname: '/acme/~/connectors/agents',
  replace: vi.fn(),
  search: '',
}));

vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ replace: navigation.replace }),
  useSearchParams: () => new URLSearchParams(navigation.search),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    apps: { app: 'https://app.genfeed.ai' },
    mcpEndpoint: 'https://mcp.genfeed.ai/mcp',
  },
}));

describe('ConnectorsAgentsContent', () => {
  beforeEach(() => {
    navigation.search = '';
    navigation.replace.mockReset();
  });

  it('opens on the Claude steps, with the instance MCP URL', () => {
    render(<ConnectorsAgentsContent />);

    expect(screen.getByRole('heading', { name: 'Claude' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'claude mcp add --transport http genfeed --scope user https://mcp.genfeed.ai/mcp',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Claude' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('lists every agent in the column beside the steps', () => {
    render(<ConnectorsAgentsContent />);

    expect(
      screen
        .getAllByRole('button')
        .filter((button) => button.hasAttribute('aria-pressed'))
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual([
      'Claude',
      'Codex',
      'Grok',
      'Meta Muse',
      'Other clients',
      'Agent prompt',
    ]);
  });

  it('shows the Grok prompt for ?client=grok', () => {
    navigation.search = 'client=grok';
    render(<ConnectorsAgentsContent />);

    expect(
      screen.getByRole('heading', { name: 'Paste this prompt' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Copy Grok prompt' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Grok' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('falls back to Claude for an unknown client', () => {
    navigation.search = 'client=nope';
    render(<ConnectorsAgentsContent />);

    expect(screen.getByRole('heading', { name: 'Claude' })).toBeInTheDocument();
  });

  it('puts the picked agent in the address and drops it for Claude', () => {
    navigation.search = 'client=grok';
    render(<ConnectorsAgentsContent />);

    fireEvent.click(screen.getByRole('button', { name: 'Codex' }));
    expect(navigation.replace).toHaveBeenLastCalledWith(
      '/acme/~/connectors/agents?client=codex',
      { scroll: false },
    );

    fireEvent.click(screen.getByRole('button', { name: 'Claude' }));
    expect(navigation.replace).toHaveBeenLastCalledWith(
      '/acme/~/connectors/agents',
      { scroll: false },
    );
  });

  it('filters the agent list by what is typed and says when nothing matches', () => {
    render(<ConnectorsAgentsContent />);

    const search = screen.getByRole('textbox', { name: 'Search agents' });
    fireEvent.change(search, { target: { value: 'grok' } });
    expect(screen.queryByRole('button', { name: 'Codex' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Grok' })).toBeInTheDocument();

    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(screen.getByText('No agent matches "zzz".')).toBeInTheDocument();
  });
});
