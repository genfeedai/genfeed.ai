import type { BrandForCompleteness } from '@genfeedai/helpers';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import ui from '../../../../../../apps/web/messages/en/ui.json';
import BrandCompletenessCard from './BrandCompletenessCard';

vi.mock('@genfeedai/hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    brandSlug: 'brand',
    href: (path: string) => `/acme/brand${path}`,
  }),
}));

function renderCard(brand: BrandForCompleteness) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ ui }}>
      <BrandCompletenessCard brand={brand} />
    </NextIntlClientProvider>,
  );
}

describe('BrandCompletenessCard', () => {
  it('paints progress fills with foreground so they read on a dark canvas', () => {
    renderCard({ id: 'brand-1', label: 'Acme' });

    const card = screen.getByTestId('brand-completeness-card');
    const fills = card.querySelectorAll('.bg-foreground\\/60');

    expect(fills.length).toBeGreaterThanOrEqual(2);
    expect(card.querySelector('.bg-primary')).toBeNull();
  });

  it('labels the overall progress bar with the card heading', () => {
    renderCard({ id: 'brand-1', label: 'Acme' });

    const heading = screen.getByRole('heading', { name: 'Brand context' });
    const progress = screen.getByRole('progressbar', { name: 'Brand context' });

    expect(progress).toHaveAttribute('aria-labelledby', heading.id);
  });

  it('toggles incomplete groups with aria-expanded and aria-controls while keeping complete groups non-interactive', async () => {
    const user = userEvent.setup();
    renderCard({
      description: 'AI content studio',
      id: 'brand-1',
      label: 'Acme',
      logo: 'https://cdn.example.com/logo.png',
      text: 'Write crisp product copy.',
    });

    // Identity group is 100% complete — must not render as a dead toggle button.
    expect(
      screen.queryByRole('button', { name: /Identity/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Identity')).toHaveClass('line-through');

    // Voice group is incomplete — renders an accessible disclosure button.
    const voiceToggle = screen.getByRole('button', { name: /Voice/i });
    expect(voiceToggle).toHaveAttribute('aria-expanded', 'false');
    expect(voiceToggle).toHaveClass('normal-case', 'focus-visible:ring-2');
    const controlsId = voiceToggle.getAttribute('aria-controls');
    expect(controlsId).toBeTruthy();

    await user.click(voiceToggle);
    expect(voiceToggle).toHaveAttribute('aria-expanded', 'true');
    const panel = document.getElementById(controlsId as string);
    expect(panel).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Tone' })).toHaveAttribute(
      'href',
      expect.stringContaining('settings=brand%2Fbrand-kit#voice'),
    );

    await user.click(voiceToggle);
    expect(voiceToggle).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById(controlsId as string)).toBeNull();
  });

  it('renders the interview shortcut as a standalone link not nested inside a button', () => {
    renderCard({ id: 'brand-1', label: 'Acme' });

    const interviewLink = screen.getByRole('link', {
      name: 'Interview me to fill gaps →',
    });
    expect(interviewLink).toHaveAttribute(
      'href',
      expect.stringContaining('settings=brand%2Fbrand-kit%2Fsetup'),
    );
    expect(interviewLink.closest('button')).toBeNull();
    expect(interviewLink).toHaveClass('normal-case', 'focus-visible:ring-2');
  });

  it('returns null when every completeness group is 100%', () => {
    const { container } = renderCard({
      agentConfig: {
        persona: 'Direct and pragmatic',
        strategy: {
          competitors: ['Comp A'],
          contentTypes: ['video'],
          frequency: 'daily',
          goals: ['growth'],
          offers: ['Pro'],
          platforms: ['twitter'],
        },
        voice: {
          audience: ['founders'],
          doNotSoundLike: ['hype'],
          messagingPillars: ['speed'],
          sampleOutput: 'Ship faster.',
          style: 'concise',
          tone: 'confident',
          values: ['clarity'],
        },
      },
      description: 'AI content studio',
      id: 'brand-1',
      label: 'Acme',
      logo: 'https://cdn.example.com/logo.png',
      primaryColor: '#2563EB',
      references: ['ref-1'],
      text: 'Write crisp product copy.',
    });

    expect(container).toBeEmptyDOMElement();
  });
});
