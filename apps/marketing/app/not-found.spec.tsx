import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import NotFound, { metadata } from './not-found';

describe('website not found page', () => {
  it('gives humans and agents concrete recovery routes', () => {
    const html = renderToStaticMarkup(<NotFound />);

    expect(html).toContain('Page not found');
    expect(html).toContain('href="/sitemap.xml"');
    expect(html).toContain('href="/llms.txt"');
    expect(html).toContain('href="https://docs.genfeed.ai"');
  });

  it('declares the current website card with its real size and type', () => {
    expect(metadata.openGraph.images).toEqual({
      alt: 'Genfeed.ai',
      height: 630,
      type: 'image/png',
      url: 'https://genfeed.ai/og?v=giants-1',
      width: 1200,
    });
  });
});
