import { NO_MODEL_PRICES } from '@data/model-prices';
import {
  MARKUP_WORDING,
  SAMPLE_MODEL_PRICES,
} from '@data/model-prices.fixture';
import { render, screen } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import AboutContent from './about-content';

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: ComponentProps<'a'>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@web-hooks/ui/use-marketing-entrance', () => ({
  useMarketingEntrance: () => ({ current: null }),
}));

vi.mock('@web-components/PageLayout', () => ({
  default: ({
    children,
    description,
    title,
  }: {
    children: ReactNode;
    description: ReactNode;
    title: ReactNode;
  }) => (
    <main>
      <h1>{title}</h1>
      <p>{description}</p>
      {children}
    </main>
  ),
}));

describe('AboutContent', () => {
  it('opens with a one-sentence definition under a single H1', () => {
    render(<AboutContent prices={SAMPLE_MODEL_PRICES} />);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(
      screen.getByText(
        /^Genfeed is the content studio you run from your own agent/,
      ),
    ).toBeInTheDocument();
  });

  it('says the price is in credits, not what we add to it', () => {
    const { container } = render(<AboutContent prices={SAMPLE_MODEL_PRICES} />);

    expect(container).toHaveTextContent(
      'in credits, and you see the price before you generate',
    );
    expect(container).not.toHaveTextContent(MARKUP_WORDING);
  });

  it('renders every about-page section as an H2', () => {
    render(<AboutContent prices={SAMPLE_MODEL_PRICES} />);

    for (const name of [
      'What Genfeed does',
      'What makes Genfeed different',
      'Who uses Genfeed',
      'The team behind Genfeed',
      'How Genfeed works',
      'Key facts',
      'Frequently asked questions',
    ]) {
      expect(
        screen.getByRole('heading', { level: 2, name }),
      ).toBeInTheDocument();
    }
  });

  it('lists key facts as a crawlable definition list', () => {
    const { container } = render(<AboutContent prices={SAMPLE_MODEL_PRICES} />);

    const terms = Array.from(container.querySelectorAll('dl dt')).map(
      (term) => term.textContent,
    );

    expect(terms).toEqual(
      expect.arrayContaining([
        'Company name',
        'Founded',
        'Founder',
        'Headquarters',
        'Pricing',
        'Contract terms',
        'Competitors',
        'Social',
      ]),
    );
  });

  it('states every plan in the pricing fact, matching the pricing page', () => {
    const { container } = render(<AboutContent prices={SAMPLE_MODEL_PRICES} />);

    const terms = Array.from(container.querySelectorAll('dl dt'));
    const pricing = terms.find((term) => term.textContent === 'Pricing');

    expect(pricing?.nextElementSibling?.textContent).toBe(
      'Pay As You Go (credits from $10), Creator ($19/month), Pro ($49/month), Team ($149/month), Scale ($499/month), Done with you (from $999/month). Credits cost $0.01 each on Pay As You Go and less on Scale.',
    );
  });

  it('answers the cost question with every plan', () => {
    render(<AboutContent prices={SAMPLE_MODEL_PRICES} />);

    expect(
      screen.getByText(
        'There is no free tier on the cloud: setting up your brand is free, then you start with $5. Pay As You Go is pay per output, at one cent per credit. Creator is $19/month, Pro is $49/month, Team is $149/month, Scale is $499/month, and Done with you is from $999/month.',
      ),
    ).toBeInTheDocument();
  });

  it('quotes the FLUX.3 price only when it has one', () => {
    const { container, rerender } = render(
      <AboutContent prices={SAMPLE_MODEL_PRICES} />,
    );
    expect(container).toHaveTextContent(
      'A FLUX.3 image costs 11 credits at 1K. Video, voice and articles are priced',
    );

    rerender(<AboutContent prices={NO_MODEL_PRICES} />);
    expect(container).not.toHaveTextContent('FLUX.3 image costs');
    expect(container).toHaveTextContent(
      'one credit is one cent. Images, video, voice and articles are priced',
    );
  });
});
