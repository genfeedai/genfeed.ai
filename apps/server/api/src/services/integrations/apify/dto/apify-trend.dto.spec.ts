import 'reflect-metadata';

import {
  GetTrendingHashtagsDto,
  GetTrendingSoundsDto,
  GetViralVideosDto,
} from '@api/services/integrations/apify/dto/apify-trend.dto';
import { Platform, Timeframe } from '@genfeedai/contracts';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';

describe('Apify trend query DTOs', () => {
  it('coerces numeric limits and accepts known timeframes', async () => {
    const videos = plainToInstance(GetViralVideosDto, {
      limit: '10',
      platform: Platform.TIKTOK,
      timeframe: Timeframe.D7,
    });
    expect(videos.limit).toBe(10);
    await expect(validate(videos)).resolves.toEqual([]);
  });

  it.each([GetTrendingHashtagsDto, GetTrendingSoundsDto])(
    'validates relevance and timeframe on %s',
    async (QueryDto) => {
      expect(
        await validate(
          plainToInstance(QueryDto, {
            relevance: 'brand',
            timeframe: Timeframe.H72,
            platform: Platform.TIKTOK,
          }),
        ),
      ).toEqual([]);
      expect(
        await validate(
          plainToInstance(QueryDto, {
            relevance: 'invalid',
            timeframe: 'all-time',
          }),
        ),
      ).not.toEqual([]);
    },
  );

  it('rejects out-of-range limits', async () => {
    const hashtags = plainToInstance(GetTrendingHashtagsDto, { limit: 0 });
    const sounds = plainToInstance(GetTrendingSoundsDto, { limit: 101 });

    expect(await validate(hashtags)).not.toEqual([]);
    expect(await validate(sounds)).not.toEqual([]);
  });
});
