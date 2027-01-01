import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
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

// Has its own test; here it only has to stand under the list.
vi.mock('./agent-wake-section', () => ({
  default: () => <section aria-label="Wake my agent" />,
}));

describe('ConnectorsAgentsContent', () => {
  beforeEach(() => {
    navigation.search = '';
    navigation.replace.mockReset();
  });

  it('lists every agent as a bordered list, not a table', () => {
    render(<ConnectorsAgentsContent />);

    const list = within(screen.getByTestId('connectors-agent-list'));
    expect(
      list.getAllByRole('button').map((row) => row.getAttribute('aria-label')),
    ).toEqual([
      'Claude',
      'Codex',
      'Grok',
      'Meta Muse',
      'Other clients',
      'Agent prompt',
    ]);
    expect(screen.queryByRole('table')).toBeNull();
    expect(
      screen.getByRole('region', { name: 'Wake my agent' }),
    ).toBeInTheDocument();
  });

  it('opens an agent in place and puts it in the address', () => {
    render(<ConnectorsAgentsContent />);

    fireEvent.click(screen.getByRole('button', { name: 'Codex' }));
    expect(navigation.replace).toHaveBeenLastCalledWith(
      '/acme/~/connectors/agents?client=codex',
      { scroll: false },
    );
  });

  it('shows the Claude steps, with the instance MCP URL, for ?client=claude', () => {
    navigation.search = 'client=claude';
    render(<ConnectorsAgentsContent />);

    expect(screen.getByRole('heading', { name: 'Claude' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'claude mcp add --transport http genfeed --scope user https://mcp.genfeed.ai/mcp',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('connectors-agent-list')).toBeNull();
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
  });

  it('shows the list for an unknown client', () => {
    navigation.search = 'client=nope';
    render(<ConnectorsAgentsContent />);

    expect(screen.getByTestId('connectors-agent-list')).toBeInTheDocument();
  });
});
