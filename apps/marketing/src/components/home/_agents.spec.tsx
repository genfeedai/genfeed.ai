import { render, screen } from '@testing-library/react';
import HomeAgents from '@web-components/home/_agents';
import type { ImgHTMLAttributes } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/image', () => ({
  default: ({
    unoptimized: _unoptimized,
    ...props
  }: ImgHTMLAttributes<HTMLImageElement> & { unoptimized?: boolean }) => (
    <span data-src={typeof props.src === 'string' ? props.src : undefined} />
  ),
}));

describe('HomeAgents', () => {
  it('tells visitors to start in their agent and review in the dashboard', () => {
    render(<HomeAgents />);

    expect(
      screen.getByRole('heading', { level: 2, name: 'Start in your agent' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Add Genfeed over MCP and work where you already work. The dashboard is where you review drafts, publish and see what worked.',
      ),
    ).toBeInTheDocument();
  });

  it.each([
    [
      'en',
      /^Connected YouTube channels work only in the Genfeed app\. .*excluded from our MCP server, external API and AI agent connectors\.$/,
    ],
    [
      'de',
      /^Verbundene YouTube-Kanäle funktionieren nur in der Genfeed-App\. .*von unserem MCP-Server, der externen API und den Konnektoren für KI-Agenten ausgeschlossen\.$/,
    ],
    [
      'es',
      /^Los canales de YouTube conectados funcionan solo en la aplicación de Genfeed\. .*excluidos de nuestro servidor MCP, de la API externa y de los conectores para agentes de IA\.$/,
    ],
    [
      'fr',
      /^Les chaînes YouTube connectées fonctionnent uniquement dans l’application Genfeed\. .*exclues de notre serveur MCP, de l’API externe et des connecteurs pour agents IA\.$/,
    ],
  ] as const)(
    'says in %s that connected YouTube channels are app-only and closed to agents',
    (locale, note) => {
      render(<HomeAgents locale={locale} />);

      expect(screen.getByText(note)).toBeInTheDocument();
    },
  );

  it.each([
    ['Claude', '/claude'],
    ['OpenAI', '/chatgpt'],
    ['Cursor', '/cursor'],
    ['Gemini CLI', '/gemini'],
    ['OpenClaw', '/openclaw'],
    ['Hermes', '/hermes'],
    ['Grok', '/grok'],
    ['Meta Muse', '/muse'],
  ])('links %s to its install page at %s', (name, href) => {
    render(<HomeAgents />);

    expect(screen.getByRole('link', { name })).toHaveAttribute('href', href);
  });

  it('lists the agent families under the section heading', () => {
    render(<HomeAgents />);

    expect(screen.getByRole('list')).toHaveAttribute(
      'aria-labelledby',
      'home-agents-heading',
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(8);
  });
});
