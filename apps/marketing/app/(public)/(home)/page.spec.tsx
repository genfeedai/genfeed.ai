// biome-ignore assist/source/organizeImports: External packages precede project aliases.
import { render, screen } from '@testing-library/react';
import type { ResolvingMetadata } from 'next';
import { isValidElement, Suspense } from 'react';
import { describe, expect, it, vi } from 'vitest';

import * as PageModule from '@public/(home)/page';
import { runPageModuleTests } from '@shared/pages/pageTestUtils';

vi.mock('@web-components/home/_proof', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@web-components/home/_proof')>();
  return {
    ...actual,
    default: () => {
      throw new Promise(() => {});
    },
  };
});

runPageModuleTests('apps/marketing/app/(public)/(home)/page', PageModule);

describe('homepage metadata', () => {
  it('positions Genfeed by what it does, not by its category', async () => {
    const parent = Promise.resolve({
      openGraph: { images: ['https://cdn.genfeed.ai/previous.jpg'] },
    }) as ResolvingMetadata;

    const result = await PageModule.generateMetadata({}, parent);

    expect(result.title).toBe(
      'Genfeed.ai | Your content studio, run by agents',
    );
    expect(result.description).toBe(
      'Genfeed is the content studio you run from your own agent. Video, images, posts, articles, newsletters and voice, made on your brand, published and tracked.',
    );
    expect(result.openGraph?.description).toBe(result.description);
    expect(result.twitter?.description).toBe(result.description);
    expect(result.openGraph?.title).toBe(result.title);
    expect(result.twitter?.title).toBe(result.title);
    expect(result.openGraph?.images).toEqual([
      expect.objectContaining({
        url: 'https://genfeed.ai/og/home?v=giants-1',
        width: 1200,
        height: 630,
        type: 'image/png',
      }),
    ]);
  });

  it('offers the OG video as og:video beside the og:image fallback', async () => {
    const parent = Promise.resolve({}) as ResolvingMetadata;

    const result = await PageModule.generateMetadata({}, parent);

    expect(result.openGraph?.videos).toEqual([
      {
        height: 630,
        type: 'video/mp4',
        url: 'https://cdn.genfeed.ai/assets/og/home-giants-1.mp4',
        width: 1200,
      },
    ]);
    expect(result.openGraph?.images).toHaveLength(1);
  });
});

describe('homepage campaign', () => {
  it('leads with a single brief, sign-up, the agent prompt and one board', () => {
    render(<PageModule.default />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveAccessibleName(
      'One brief. A week of content.',
    );
    expect(screen.getByTestId('home-hero-actions')).toHaveTextContent(
      'Start for $5Copy Prompt',
    );
    expect(screen.getAllByTestId('home-brief-scene')).toHaveLength(1);
    expect(
      screen.getAllByRole('button', { name: /^Example prompt for / }),
    ).toHaveLength(8);
  });
});

describe('homepage streaming boundary', () => {
  it('streams HomeProof inside a Suspense boundary so the hero renders immediately with a fallback', () => {
    render(<PageModule.default />);

    expect(screen.getByTestId('home-reveal')).toBeInTheDocument();
    expect(screen.getByTestId('home-proof-fallback')).toBeInTheDocument();

    const tree = PageModule.default();
    expect(isValidElement(tree)).toBe(true);
    const homeContentElement = (
      tree.props as {
        children: [unknown, React.ReactElement<{ proof: React.ReactElement }>];
      }
    ).children[1];
    expect(homeContentElement.props.proof.type).toBe(Suspense);
  });
});
