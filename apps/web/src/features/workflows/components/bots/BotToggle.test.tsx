// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    href: (path: string) => `/acme/moonrise${path}`,
    orgSlug: 'acme',
  }),
}));

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: ComponentProps<'a'>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: vi.fn() }),
}));

const { default: BotToggle } = await import('./BotToggle');

describe('BotToggle', () => {
  it('links back to the automation overview', () => {
    render(
      <BotToggle
        title="Twitter/X Reply Bot"
        description="Automatically reply to mentions"
        icon={<span />}
        iconBgColor="bg-foreground/10"
        editorPath="/automation/workflows/twitter-reply"
        configItems={[]}
      />,
    );

    expect(
      screen.getByRole('link', { name: 'Back to automation' }),
    ).toHaveAttribute('href', '/acme/moonrise/automation/overview');
  });

  it('scopes the editor link to the active org and brand', () => {
    render(
      <BotToggle
        title="Twitter/X Reply Bot"
        description="Automatically reply to mentions"
        icon={<span />}
        iconBgColor="bg-foreground/10"
        editorPath="/automation/workflows/twitter-reply"
        configItems={[{ label: 'Tone', value: 'Professional' }]}
      />,
    );

    expect(
      screen.getByRole('link', { name: /advanced settings/i }),
    ).toHaveAttribute(
      'href',
      '/acme/moonrise/automation/workflows/twitter-reply',
    );
  });
});
