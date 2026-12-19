import type { Article } from '@models/content/article.model';
import { act, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ArticleDetail, {
  ArticleAbout,
  buildArticleApplyHref,
  formatArticlePublishedAt,
} from './article-detail';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const trackPublicView = vi.hoisted(() => vi.fn(async () => 1284));

vi.mock('@data/public-views', () => ({ trackPublicView }));

vi.mock('@web-components/creator/article-cover', () => ({
  default: () => <div>cover</div>,
}));

describe('formatArticlePublishedAt', () => {
  it('formats publishedAt in UTC so SSR matches the client', () => {
    expect(formatArticlePublishedAt('2026-07-21T00:00:00.000Z')).toBe(
      'July 21, 2026',
    );
    expect(formatArticlePublishedAt('2026-07-21T23:00:00.000Z')).toBe(
      'July 21, 2026',
    );
  });
});

describe('ArticleAbout', () => {
  it('renders Genfeed as the publisher when an article has no brand', () => {
    render(<ArticleAbout />);

    expect(
      screen.getByRole('heading', { name: 'About Genfeed' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'More from Genfeed' }),
    ).toHaveAttribute('href', '/@genfeedai');
    expect(
      screen.getByRole('img', { name: 'Genfeed logo' }).getAttribute('src'),
    ).toContain('logo.svg');
    expect(screen.getByRole('link', { name: /twitter\/x/i })).toHaveAttribute(
      'href',
      'https://x.com/genfeedai',
    );
  });

  it('shows the vector mark for Genfeed even when its brand has a logo', () => {
    const brand = {
      label: 'Genfeed.ai',
      logoUrl: 'https://cdn.genfeed.ai/logos/genfeed.jpg',
      slug: 'genfeedai',
    } as Article['brand'];

    render(<ArticleAbout brand={brand} handle="genfeedai" />);

    expect(
      screen.getByRole('img', { name: 'Genfeed.ai logo' }).getAttribute('src'),
    ).toContain('logo.svg');
  });

  it('attributes a branded article to that brand', () => {
    const brand = {
      description: 'Independent stories about design and technology.',
      label: 'Lunar',
      logoUrl: 'https://cdn.genfeed.ai/logos/lunar.jpg',
      slug: 'lunar',
      twitterUrl: 'https://x.com/lunar',
    } as Article['brand'];

    render(<ArticleAbout brand={brand} handle="lunar" />);

    expect(
      screen.getByRole('heading', { name: 'About Lunar' }),
    ).toBeInTheDocument();
    expect(screen.getByText(brand.description)).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'More from Lunar' }),
    ).toHaveAttribute('href', '/@lunar');
    expect(screen.getByRole('link', { name: /twitter\/x/i })).toHaveAttribute(
      'href',
      'https://x.com/lunar',
    );
  });
});

describe('ArticleDetail', () => {
  const article = {
    content: '<h2>Stage 1: Build the cast</h2><p>Body</p>',
    id: 'article-1',
    label: 'Show HN',
    slug: 'how-to-launch-an-open-source-product-on-show-hn-and-product-hunt',
  } as Article;

  it('links the creator and their articles in the breadcrumb', () => {
    render(
      <ArticleDetail article={article} handle="genfeedai" isPreview={false} />,
    );

    const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(
      within(breadcrumb).getByRole('link', { name: '@genfeedai' }),
    ).toHaveAttribute('href', '/@genfeedai');
    expect(
      within(breadcrumb).getByRole('link', { name: 'articles' }),
    ).toHaveAttribute('href', '/@genfeedai/articles');
  });

  it('outlines the sections beside the body, below the public topbar', () => {
    const { container } = render(
      <ArticleDetail article={article} handle="genfeedai" isPreview={false} />,
    );

    const outline = screen.getByRole('navigation', { name: 'On this page' });
    expect(
      within(outline).getByRole('link', { name: 'Stage 1: Build the cast' }),
    ).toHaveAttribute('href', '#stage-1-build-the-cast');
    const sticky = container.querySelector('.lg\\:sticky');
    expect(sticky).toHaveClass('lg:top-24');
  });

  it('counts the visit but does not show the view count', async () => {
    render(
      <ArticleDetail article={article} handle="genfeedai" isPreview={false} />,
    );

    await vi.waitFor(() =>
      expect(trackPublicView).toHaveBeenCalledWith(
        'article',
        article.id,
        expect.any(AbortSignal),
      ),
    );
    expect(screen.queryByText('1,284')).not.toBeInTheDocument();
  });

  it('ends with an invitation to make your own, carrying the referral code', () => {
    render(
      <ArticleDetail
        article={article}
        handle="genfeedai"
        isPreview={false}
        referralCode="frend2345xyz"
      />,
    );

    expect(
      screen.getByRole('heading', { name: 'Run content from your own agent' }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText(
        'Video, images, posts and articles, made on your brand.',
      ),
    ).toHaveLength(2);
    // One offer in the outline rail, one at the end of the article.
    const links = screen.getAllByRole('link', { name: 'Start creating' });
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(
        new URL(link.getAttribute('href') ?? '').searchParams.get('ref'),
      ).toBe('frend2345xyz');
    }
  });

  it('keeps the view count and the invitation out of previews', async () => {
    render(<ArticleDetail article={article} handle="genfeedai" isPreview />);
    // Let any count request settle before asserting it never showed.
    await act(async () => undefined);

    expect(
      screen.queryByRole('link', { name: 'Start creating' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('1,284')).not.toBeInTheDocument();
  });

  it('offers a copy of the canonical article link', () => {
    render(
      <ArticleDetail article={article} handle="genfeedai" isPreview={false} />,
    );

    expect(screen.getByRole('button', { name: 'Copy link' })).toBeVisible();
  });
});

describe('buildArticleApplyHref', () => {
  it('links the guide to a new agent chat in the app', () => {
    const href = buildArticleApplyHref('A useful guide');

    expect(href).toMatch(/^https:\/\/app\.genfeed\.ai\/agent\/new\?prompt=/);
    expect(new URL(href).searchParams.get('prompt')).toContain(
      '"A useful guide"',
    );
  });
});

describe('Genfeed article resources', () => {
  const article = {
    id: 'article-1',
    label: 'Prompt guide',
    slug: 'how-to-prompt-ai-images-videos-and-audio',
  } as Article;
  it('offers a real free skill and public Pro offer on a Genfeed guide', () => {
    render(<ArticleDetail article={article} isPreview={false} />);
    expect(
      screen.getByRole('link', { name: 'Get the free skill' }),
    ).toHaveAttribute(
      'href',
      'https://github.com/genfeedai/skills/tree/master/media/cinematic-prompting',
    );
    expect(
      screen.getByRole('link', { name: 'Explore Skills Pro' }),
    ).toHaveAttribute('href', '/skills');
  });
  it('keeps promotion out of unpublished previews', () => {
    render(<ArticleDetail article={article} isPreview />);
    expect(
      screen.queryByRole('link', { name: 'Get the free skill' }),
    ).not.toBeInTheDocument();
  });
  it('keeps Genfeed promotion out of a customer publication with the same slug', () => {
    render(
      <ArticleDetail
        article={
          {
            ...article,
            brand: { label: 'Customer', slug: 'customer' },
          } as Article
        }
        handle="customer"
        isPreview={false}
      />,
    );
    expect(
      screen.queryByRole('link', { name: 'Get the free skill' }),
    ).not.toBeInTheDocument();
  });
});

describe('article navigation and actions', () => {
  it.each(['analysis', 'essay', 'news', 'review', undefined])(
    'keeps section links without a guide pitch for %s',
    (category) => {
      render(
        <ArticleDetail
          article={
            {
              id: 'a',
              label: 'Compute',
              category,
              content: '<h2>Hardware</h2><p>Costs</p>',
            } as Article
          }
          handle="author"
          isPreview={false}
        />,
      );
      expect(
        screen.queryByRole('link', { name: /apply this guide/i }),
      ).toBeNull();
      expect(screen.queryByText(/read the guide/i)).toBeNull();
      const summary = screen.getByText('On this page', { selector: 'summary' });
      expect(summary.closest('details')).not.toHaveAttribute('open');
      summary.click();
      expect(
        within(
          screen.getByRole('navigation', { name: 'Article sections' }),
        ).getByRole('link', { name: 'Hardware' }),
      ).toHaveAttribute('href', '#hardware');
    },
  );
  it.each(['guide', 'tutorial'])('keeps apply for %s', (category) => {
    render(
      <ArticleDetail
        article={{ id: 'a', label: 'Learn', category } as Article}
        isPreview={false}
      />,
    );
    expect(
      screen.getByRole('link', { name: /apply this guide/i }),
    ).toBeInTheDocument();
  });
});
