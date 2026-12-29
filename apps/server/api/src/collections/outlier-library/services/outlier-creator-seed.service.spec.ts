import {
  creatorOfVideo,
  OutlierCreatorSeedService,
} from '@api/collections/outlier-library/services/outlier-creator-seed.service';
import { Platform } from '@genfeedai/contracts';
import type { OutlierLibraryCreatorInput } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';

describe('creatorOfVideo', () => {
  it('names a TikTok creator by the lowercase handle, so two scrapes stay one row', () => {
    expect(
      creatorOfVideo({ creatorHandle: '@DancerOne', platform: 'tiktok' }),
    ).toEqual({
      externalId: 'dancerone',
      handle: 'DancerOne',
      platform: Platform.TIKTOK,
    });
  });

  it('skips a video with no creator and a platform the library does not seed from', () => {
    expect(creatorOfVideo({ platform: 'tiktok' })).toBeNull();
    expect(
      creatorOfVideo({ creatorHandle: 'someone', platform: 'youtube' }),
    ).toBeNull();
  });
});

describe('OutlierCreatorSeedService.seedFromNicheList', () => {
  it('tracks every hand-listed account as a creator or a brand', async () => {
    const tracked: OutlierLibraryCreatorInput[] = [];
    const service = new OutlierCreatorSeedService(
      {
        trackCreator: async (input: OutlierLibraryCreatorInput) => {
          tracked.push(input);
          return input.externalId;
        },
      } as never,
      {} as never,
      {} as never,
    );

    await service.seedFromNicheList();

    const kinds = new Map(tracked.map((c) => [c.handle, c.postedBy]));
    expect(kinds.get('therundownai')).toBe('brand');
    expect(kinds.get('jiffpom')).toBe('creator');
    expect([...kinds.values()]).not.toContain(undefined);
  });
});
