import { getAppSignUpUrl } from '@data/app-links';
import { getProductBySlug } from '@data/products.data';
import ProductPage from '@public/[slug]/product-page';
import { fireEvent, render, screen } from '@testing-library/react';
import { AGENT_CONNECT_EVENT } from '@web-components/buttons/connect-agent/connect-agent.event';
import type { ComponentProps, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: ComponentProps<'a'>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@web-components/PageLayout', () => ({
  default: ({
    children,
    title,
    description,
    heroActions,
    heroVisual,
  }: {
    children: ReactNode;
    title: string;
    description: string;
    heroActions: ReactNode;
    heroVisual: ReactNode;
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

describe('ProductPage', () => {
  it('renders the hire-agents page with tagline and agent library categories', () => {
    const product = getProductBySlug('hire-agents');
    if (!product) {
      throw new Error('Expected fixture product "hire-agents" to exist');
    }

    render(<ProductPage product={product} />);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    for (const link of screen.getAllByRole('link', {
      name: /Open Agent Library/,
    })) {
      expect(link).toHaveAttribute('href', getAppSignUpUrl());
    }
    expect(
      screen.getByText(/Operate Genfeed through a unified agent interface\./i),
    ).toBeInTheDocument();

    expect(screen.getByText('Social / engagement agents')).toBeInTheDocument();
    expect(screen.getByText('Workflow agents')).toBeInTheDocument();
    expect(screen.getByText('Content agents')).toBeInTheDocument();

    expect(screen.getByText('Twitch Chat Agent')).toBeInTheDocument();
    expect(screen.getByText('Workflow Trigger Agent')).toBeInTheDocument();
    expect(screen.getByText('Newsletter Agent')).toBeInTheDocument();
  });

  it('opens the connect dialog from every Connect Agent control on /mcp', () => {
    const product = getProductBySlug('mcp');
    if (!product) {
      throw new Error('Expected fixture product "mcp" to exist');
    }
    const onConnect = vi.fn();
    window.addEventListener(AGENT_CONNECT_EVENT, onConnect);

    render(<ProductPage product={product} />);

    const buttons = screen.getAllByRole('button', { name: 'Connect Agent' });
    expect(buttons).toHaveLength(3);
    for (const button of buttons) {
      fireEvent.click(button);
    }
    expect(onConnect).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole('link', { name: /Connect Agent/ })).toBeNull();

    window.removeEventListener(AGENT_CONNECT_EVENT, onConnect);
  });

  it.each([
    [
      'docs',
      'Read the guides and API reference, or contribute fixes on GitHub.',
    ],
    [
      'mobile',
      'Join the alpha and approve, review and publish from your phone.',
    ],
    [
      'extension',
      'Use your Genfeed account to save sources and write posts as you browse.',
    ],
    ['chatgpt', 'Get started with ChatGPT Integration on Genfeed.'],
  ])('writes the %s final CTA for that product', (slug, body) => {
    const product = getProductBySlug(slug);
    if (!product) {
      throw new Error(`Expected fixture product "${slug}" to exist`);
    }

    render(<ProductPage product={product} />);

    expect(screen.getByText(body)).toBeInTheDocument();
  });
});
