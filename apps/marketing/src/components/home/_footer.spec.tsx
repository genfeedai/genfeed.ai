import { fireEvent, render, screen } from '@testing-library/react';
import { AGENT_CONNECT_EVENT } from '@web-components/buttons/connect-agent/connect-agent.event';
import * as Module from '@web-components/home/_footer';
import HomeFooter, { WEBSITE_SECTIONS } from '@web-components/home/_footer';
import type { ImgHTMLAttributes, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/image', () => ({
  default: (props: ImgHTMLAttributes<HTMLImageElement>) => (
    <span aria-label={props.alt ?? ''} role="img" />
  ),
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@genfeedai/services/core/environment.service', () => ({
  EnvironmentService: {
    bookingUrl: 'https://example.com/book',
    logoURL: 'https://genfeed.ai/logo.png',
    social: {
      discord: 'https://discord.gg/genfeed',
      instagram: 'https://instagram.com/genfeed',
      tiktok: 'https://tiktok.com/@genfeed',
      twitter: 'https://x.com/genfeed',
      youtube: 'https://youtube.com/@genfeed',
    },
  },
}));

describe('Footer Component', () => {
  it('exports a default component', () => {
    expect(Module).toHaveProperty('default');
    expect(typeof Module.default).toBe('function');
  });

  it('stays a navigation aid rather than a sitemap', () => {
    const links = WEBSITE_SECTIONS.flatMap((section) => section.links);

    expect(WEBSITE_SECTIONS).toHaveLength(4);
    expect(links.length).toBeLessThanOrEqual(21);
  });

  it('lists every destination exactly once', () => {
    const hrefs = WEBSITE_SECTIONS.flatMap((section) =>
      section.links.map((link) => link.href),
    );

    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it('leads Solutions with Pricing and links the blog', () => {
    const solutions = WEBSITE_SECTIONS.find(
      (section) => section.title === 'Solutions',
    );
    const hrefs = WEBSITE_SECTIONS.flatMap((section) =>
      section.links.map((link) => link.href),
    );

    expect(solutions?.links[0]?.href).toBe('/pricing');
    expect(hrefs).toContain('/blog');
  });

  it('links the affiliate program under Company', () => {
    const company = WEBSITE_SECTIONS.find(
      (section) => section.title === 'Company',
    );

    expect(company?.links).toContainEqual({
      href: '/affiliates',
      label: 'Affiliates',
    });
  });

  it('links the free tools and the free agent skills', () => {
    const hrefs = WEBSITE_SECTIONS.flatMap((section) =>
      section.links.map((link) => link.href),
    );

    expect(hrefs).toContain('/tools');
    expect(hrefs).toContain('/skills');
  });

  it('leaves the legal links to the bottom bar', () => {
    const hrefs = WEBSITE_SECTIONS.flatMap((section) =>
      section.links.map((link) => link.href),
    );

    expect(hrefs).not.toContain('/terms');
    expect(hrefs).not.toContain('/privacy');
  });

  it('sends a French footer to the pages that exist in French', () => {
    render(<HomeFooter locale="fr" />);

    const hrefs = screen
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));

    expect(hrefs).toContain('/fr/pricing');
    expect(hrefs).not.toContain('/pricing');
    expect(hrefs).toContain('/models');
  });

  it('renders every section destination as a real link', () => {
    render(<HomeFooter />);

    for (const section of WEBSITE_SECTIONS) {
      expect(
        screen.getByRole('heading', { name: section.title }),
      ).toBeInTheDocument();

      for (const link of section.links) {
        expect(screen.getByRole('link', { name: link.label })).toHaveAttribute(
          'href',
          link.href,
        );
      }
    }
  });

  it('opens the connect dialog in place from Connect Agent', () => {
    const onConnect = vi.fn();
    window.addEventListener(AGENT_CONNECT_EVENT, onConnect);
    render(<HomeFooter />);

    const link = screen.getByRole('link', { name: 'Connect Agent' });
    expect(fireEvent.click(link)).toBe(false);
    expect(onConnect).toHaveBeenCalledTimes(1);

    window.removeEventListener(AGENT_CONNECT_EVENT, onConnect);
  });

  it('keeps the legal links in the bottom bar of the rendered footer', () => {
    render(<HomeFooter />);

    expect(screen.getByRole('link', { name: 'Terms' })).toHaveAttribute(
      'href',
      '/terms',
    );
    expect(screen.getByRole('link', { name: 'Privacy' })).toHaveAttribute(
      'href',
      '/privacy',
    );
  });

  it('signs readers up to the newsletter in place', () => {
    render(<HomeFooter />);

    expect(
      screen.getByRole('textbox', { name: 'Email address' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Subscribe' })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Past issues' })).toHaveAttribute(
      'href',
      '/newsletter',
    );
  });
});
