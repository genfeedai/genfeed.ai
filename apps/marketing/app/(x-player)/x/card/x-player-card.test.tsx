import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { metadata as site } from '@helpers/media/metadata/metadata.helper';
import { render, screen } from '@testing-library/react';
import { HOME_SOCIAL_VIDEO } from '@web-components/home/_assets';
import { describe, expect, it } from 'vitest';
import XPlayerCardContent from './content';
import { metadata } from './page';

describe('X player card metadata', () => {
  it('overrides this route with a player card on the final apex URL', () => {
    expect(metadata.twitter).toBeNull();
    expect(metadata.other).toMatchObject({
      'twitter:card': 'player',
      'twitter:image': 'https://genfeed.ai/og?v=giants-1',
      'twitter:player': 'https://genfeed.ai/x/card',
      'twitter:player:height': 480,
      'twitter:player:width': 640,
    });
    expect(metadata.other).not.toHaveProperty('twitter:player:stream');
    expect(metadata.alternates?.canonical).toBe('https://genfeed.ai/x/card');
    expect(metadata.openGraph?.url).toBe('https://genfeed.ai/x/card');
    expect(site.url).toBe('https://genfeed.ai');
    expect(site.cards.default).toBe('https://genfeed.ai/og?v=giants-1');
    expect(metadata.openGraph?.images).toEqual([
      expect.objectContaining({
        height: 630,
        type: 'image/png',
        url: 'https://genfeed.ai/og?v=giants-1',
        width: 1200,
      }),
    ]);
  });
});

describe('X player card page', () => {
  it('opens the product in a new tab and keeps the action in the top of the frame', () => {
    const { container } = render(<XPlayerCardContent />);

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /your content studio, run by agents/i,
      }),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open Genfeed' })).toHaveAttribute(
      'href',
      'https://genfeed.ai',
    );
    expect(screen.getByRole('link', { name: 'Open Genfeed' })).toHaveAttribute(
      'target',
      '_blank',
    );
    expect(container.querySelector('form, input, textarea, select')).toBeNull();
    const frame = container.querySelector('main > div.relative');
    expect(frame?.className).toContain('h-[70dvh]');
    expect(frame?.className).toContain('sm:h-full');
  });

  it('plays the OG video muted behind the copy', () => {
    const { container } = render(<XPlayerCardContent />);
    const video = container.querySelector('main > video');

    expect(video?.hasAttribute('autoplay')).toBe(true);
    expect(video?.hasAttribute('loop')).toBe(true);
    expect(video?.hasAttribute('playsinline')).toBe(true);
    expect(video?.getAttribute('poster')).toBe(
      'https://genfeed.ai/og/home?v=giants-1',
    );
    expect(video?.querySelector('source')?.getAttribute('src')).toBe(
      HOME_SOCIAL_VIDEO.url,
    );
  });

  it('is not listed in the LLM discovery index', () => {
    const source = readFileSync(
      join(import.meta.dirname, '../../../../src/data/llms-text.data.ts'),
      'utf8',
    );

    expect(source).not.toContain('/x/card');
  });
});
