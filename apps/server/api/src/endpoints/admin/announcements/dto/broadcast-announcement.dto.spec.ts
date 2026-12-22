import { BroadcastAnnouncementDto } from '@api/endpoints/admin/announcements/dto/broadcast-announcement.dto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';

async function tweetErrors(length: number) {
  const errors = await validate(
    plainToInstance(BroadcastAnnouncementDto, {
      body: 'Release notes',
      channels: ['twitter'],
      tweetText: 'a'.repeat(length),
    }),
  );
  return errors.filter((error) => error.property === 'tweetText');
}

describe('BroadcastAnnouncementDto tweet text', () => {
  it('accepts a post over 280 characters', async () => {
    expect(await tweetErrors(281)).toEqual([]);
  });

  it('refuses a post over the X ceiling', async () => {
    expect(await tweetErrors(25_001)).toHaveLength(1);
  });
});
