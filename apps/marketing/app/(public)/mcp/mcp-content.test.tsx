import { GENFEED_PUBLIC_MCP_URL } from '@data/agent-clients.data';
import { BOOKING_HREF } from '@data/booking.data';
import { MCP_CHANNEL_SLUGS } from '@data/mcp-channels.data';
import { getMcpConnectFamilies } from '@data/mcp-page.data';
import { fireEvent, render, screen } from '@testing-library/react';
import AgentConnectLauncher from '@web-components/agent-connect/AgentConnectLauncher';
import { describe, expect, it, vi } from 'vitest';
import McpContent from './mcp-content';
import McpPage, { generateMetadata } from './page';

vi.mock('@web-hooks/ui/use-marketing-entrance', () => ({
  useMarketingEntrance: () => ({ current: null }),
}));

describe('McpContent', () => {
  it('shows the server address and how to connect before anything else', () => {
    render(<McpContent />);

    expect(
      screen.getByRole('heading', { level: 1, name: /MCP server/ }),
    ).toBeInTheDocument();
    expect(screen.getByText(GENFEED_PUBLIC_MCP_URL)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Copy MCP server address' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('list', { name: 'Connect Claude' }),
    ).toHaveTextContent('Add custom connector');
  });

  it('swaps the steps for the agent and the app a visitor picks', () => {
    render(<McpContent />);

    fireEvent.click(screen.getByRole('radio', { name: 'Gemini CLI' }));
    expect(
      screen.getByRole('list', { name: 'Connect Gemini CLI' }),
    ).toHaveTextContent('gemini extensions install');
    expect(
      screen.getByRole('link', { name: 'Full Gemini CLI setup' }),
    ).toHaveAttribute('href', '/gemini');

    fireEvent.click(screen.getByRole('radio', { name: 'OpenAI' }));
    fireEvent.click(screen.getByText('Codex'));
    expect(
      screen.getByRole('list', { name: 'Connect Codex' }),
    ).toHaveTextContent('codex plugin marketplace add');
  });

  it('never points at an address below the steps', () => {
    for (const { clients } of getMcpConnectFamilies()) {
      for (const client of clients) {
        expect(client.instruction).not.toMatch(/URL below|`/);
      }
    }
  });

  it('opens the connect dialog from Connect Agent and links no booking page', async () => {
    render(
      <>
        <McpContent />
        <AgentConnectLauncher />
      </>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Connect Agent' }));

    expect(
      await screen.findByRole('dialog', { name: 'Connect Agent' }),
    ).toBeInTheDocument();
    expect(document.querySelector(`a[href="${BOOKING_HREF}"]`)).toBeNull();
  });

  it('links every channel page', () => {
    render(<McpContent />);

    const hrefs = screen
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));
    for (const slug of MCP_CHANNEL_SLUGS) {
      expect(hrefs).toContain(`/mcp/${slug}`);
    }
    expect(hrefs).toContain('/mcp/schedule-social-posts');
  });
});

describe('McpPage', () => {
  it('keeps the title, canonical URL and structured data', async () => {
    const meta = await generateMetadata(
      {},
      Promise.resolve({}) as unknown as Parameters<typeof generateMetadata>[1],
    );
    const { container } = render(await McpPage());
    const jsonLd = [
      ...container.querySelectorAll('script[type="application/ld+json"]'),
    ].map((script) => JSON.parse(script.textContent ?? ''));

    expect(meta.title).toMatch(/^MCP Server: Connect Any AI Agent to Genfeed/);
    expect(String(meta.alternates?.canonical)).toMatch(/\/mcp$/);
    expect(jsonLd.map((entry) => entry['@type'])).toEqual([
      'WebPage',
      'BreadcrumbList',
    ]);
  });
});
