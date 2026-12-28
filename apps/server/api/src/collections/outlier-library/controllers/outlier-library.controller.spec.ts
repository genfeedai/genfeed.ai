import 'reflect-metadata';
import {
  OutlierBaselineLookupDto,
  OutlierLibraryQueryDto,
} from '@api/collections/outlier-library/dto/outlier-library-query.dto';
import { ValidationPipe } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';

describe('outlier library list query', () => {
  it('reads string query values into a page, a limit, a platform and a tier', async () => {
    const query = await new ValidationPipe({ transform: true }).transform(
      { limit: '10', page: '2', platform: 'tiktok', tier: 'breakout' },
      { metatype: OutlierLibraryQueryDto, type: 'query' },
    );
    expect(query).toMatchObject({
      limit: 10,
      page: 2,
      platform: 'tiktok',
      tier: 'breakout',
    });
  });

  it('reads comma separated video formats into a list', async () => {
    const query = await new ValidationPipe({ transform: true }).transform(
      { videoFormat: 'demo,list' },
      { metatype: OutlierLibraryQueryDto, type: 'query' },
    );
    expect(query.videoFormat).toEqual(['demo', 'list']);
  });

  it.each([
    { platform: 'myspace' },
    { tier: 'winner' },
    { postedBy: 'agency' },
    { videoFormat: ['made_up'] },
    { page: 0 },
    { limit: 101 },
  ])('rejects %j', async (input) =>
    expect(
      (await validate(plainToInstance(OutlierLibraryQueryDto, input))).length,
    ).toBeGreaterThan(0),
  );

  it('accepts no filter at all', async () =>
    expect(
      await validate(plainToInstance(OutlierLibraryQueryDto, {})),
    ).toHaveLength(0));
});

describe('outlier baseline lookup query (#11888)', () => {
  const pipe = new ValidationPipe({ transform: true });
  const read = (value: object) =>
    pipe.transform(value, {
      metatype: OutlierBaselineLookupDto,
      type: 'query',
    });

  it('reads comma separated handles into a list, without @ or repeats', async () => {
    expect(
      await read({
        handles: '@chef.ro, shay.la,chef.ro,,',
        platform: 'tiktok',
      }),
    ).toMatchObject({ handles: ['chef.ro', 'shay.la'], platform: 'tiktok' });
  });

  it.each([
    { handles: 'a', platform: 'youtube' },
    { handles: '', platform: 'tiktok' },
    { platform: 'tiktok' },
    {
      handles: Array.from({ length: 51 }, (_, i) => `h${i}`).join(','),
      platform: 'tiktok',
    },
    { handles: 'x'.repeat(101), platform: 'tiktok' },
  ])('rejects %j', async (input) => {
    await expect(read(input)).rejects.toBeDefined();
  });
});
