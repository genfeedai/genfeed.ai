// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import common from '../../../../../messages/en/common.json';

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

function wrapper({ children }: { children: ReactNode }) {
  return (
    <NextIntlClientProvider locale="en" messages={{ common }}>
      {children}
    </NextIntlClientProvider>
  );
}

describe('BotToggle', () => {
  it('switches on and off at once, without a disabled pause', () => {
    render(
      <BotToggle
        title="Twitter/X Reply Bot"
        description="Automatically reply to mentions"
        icon={<span />}
        iconBgColor="bg-foreground/10"
        editorPath="/automation/workflows/twitter-reply"
        configItems={[]}
      />,
      { wrapper },
    );
    const toggle = screen.getByRole('switch');

    fireEvent.click(toggle);
    expect(toggle).toBeChecked();
    expect(toggle).toBeEnabled();
    expect(screen.getByText('Online')).toBeVisible();

    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(screen.getByText('Offline')).toBeVisible();
  });

  it('leaves the way back to the breadcrumb', () => {
    render(
      <BotToggle
        title="Twitter/X Reply Bot"
        description="Automatically reply to mentions"
        icon={<span />}
        iconBgColor="bg-foreground/10"
        editorPath="/automation/workflows/twitter-reply"
        configItems={[]}
      />,
      { wrapper },
    );

    expect(
      screen.queryAllByRole('link').map((link) => link.getAttribute('href')),
    ).not.toContain('/acme/moonrise/automation/overview');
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
      { wrapper },
    );

    expect(
      screen.getByRole('link', { name: /advanced settings/i }),
    ).toHaveAttribute(
      'href',
      '/acme/moonrise/automation/workflows/twitter-reply',
    );
  });
});
