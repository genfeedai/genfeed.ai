import { IngredientCategory } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import type { TrendItem } from '@genfeedai/props/trends/trends-page.props';
import { EnvironmentService } from '@genfeedai/services/core/environment.service';
import { describe, expect, it } from 'vitest';
import { pickStartOutputs, pickStartTrends } from './use-agent-start-media';

const output = (id: string, overrides: Partial<IIngredient> = {}) =>
  ({
    category: IngredientCategory.IMAGE,
    id,
    ingredientUrl: `https://cdn.test/${id}.webp`,
    promptText: `Prompt ${id}`,
    ...overrides,
  }) as IIngredient;

const trend = (id: string, overrides: Partial<TrendItem> = {}) =>
  ({ id, platform: 'tiktok', topic: `Topic ${id}`, ...overrides }) as TrendItem;

describe('pickStartOutputs', () => {
  it('keeps only outputs with a real picture and a prompt', () => {
    const picked = pickStartOutputs([
      output('no-prompt', { promptText: '  ' }),
      output('stand-in', {
        category: IngredientCategory.VIDEO,
        thumbnailUrl: `${EnvironmentService.assetsEndpoint}/placeholders/portrait.jpg`,
      }),
      output('no-poster', { category: IngredientCategory.VIDEO }),
      output('good'),
    ]);

    expect(picked).toEqual([
      {
        aspectRatio: undefined,
        id: 'good',
        pictureUrl: 'https://cdn.test/good.webp',
        prompt: 'Prompt good',
        videoUrl: undefined,
      },
    ]);
  });

  it('brings a video’s own file along until it expires', () => {
    const clip = (id: string, overrides: Partial<IIngredient> = {}) =>
      output(id, {
        category: IngredientCategory.VIDEO,
        ingredientUrl: `https://cdn.test/videos/${id}`,
        thumbnailUrl: `https://cdn.test/${id}.webp`,
        ...overrides,
      });
    const picked = pickStartOutputs([
      clip('playable'),
      clip('expired', { storageExpiredAt: '2026-01-01T00:00:00Z' }),
      clip('rendering', {
        ingredientUrl: `${EnvironmentService.assetsEndpoint}/placeholders/portrait.jpg`,
      }),
    ]);

    expect(picked.map(({ videoUrl }) => videoUrl)).toEqual([
      'https://cdn.test/videos/playable',
      undefined,
      undefined,
    ]);
  });

  it('shows one card for several versions of the same prompt, four at most', () => {
    const picked = pickStartOutputs([
      output('a', { promptText: 'Same' }),
      output('b', { promptText: 'Same' }),
      ...['c', 'd', 'e', 'f'].map((id) => output(id)),
    ]);

    expect(picked.map(({ id }) => id)).toEqual(['a', 'c', 'd', 'e']);
  });

  it('takes the shape from the stored size', () => {
    const [picked] = pickStartOutputs([
      output('wide', {
        metadata: { height: 1080, width: 1920 } as IIngredient['metadata'],
      }),
    ]);

    expect(picked.aspectRatio).toBe('1920 / 1080');
  });

  it('prefers the words the person typed over the enhanced prompt', () => {
    const [picked] = pickStartOutputs([
      output('a', {
        prompt: { original: 'A red car' } as IIngredient['prompt'],
        promptText: 'A cinematic red car at dusk, 85mm',
      }),
    ]);

    expect(picked.prompt).toBe('A red car');
  });
});

describe('pickStartTrends', () => {
  it('shows a YouTube picture wide, which cuts its black bars', () => {
    const metadata = { thumbnailUrl: 'https://cdn.test/hqdefault.jpg' };
    const picked = pickStartTrends([
      trend('yt', { metadata, platform: 'youtube' }),
      trend('tt', { metadata }),
    ]);

    expect(
      picked.map(({ aspectRatio, focus }) => [aspectRatio, focus]),
    ).toEqual([
      ['16 / 9', 'center'],
      [undefined, undefined],
    ]);
  });

  it('uses the trend’s own preview and drops a trend without one', () => {
    const picked = pickStartTrends([
      trend('none'),
      trend('own', { metadata: { thumbnailUrl: 'https://cdn.test/own.jpg' } }),
      trend('source', {
        sourcePreview: [
          { thumbnailUrl: 'https://cdn.test/source.jpg' },
        ] as TrendItem['sourcePreview'],
      }),
    ]);

    expect(picked.map(({ id, pictureUrl }) => [id, pictureUrl])).toEqual([
      ['own', 'https://cdn.test/own.jpg'],
      ['source', 'https://cdn.test/source.jpg'],
    ]);
  });
});
