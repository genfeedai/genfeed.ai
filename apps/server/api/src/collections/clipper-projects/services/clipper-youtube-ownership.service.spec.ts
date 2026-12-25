import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  CLIPPER_YOUTUBE_CHANNEL_REQUIRED_DETAIL,
  CLIPPER_YOUTUBE_NOT_OWNED_DETAIL,
  CLIPPER_YOUTUBE_RECONNECT_DETAIL,
  ClipperYoutubeOwnershipService,
} from '@api/collections/clipper-projects/services/clipper-youtube-ownership.service';
import { YOUTUBE_SOURCE_UNAVAILABLE_DETAIL } from '@api/collections/workflows/services/youtube-url.util';
import type { YoutubeMetadataService } from '@api/services/integrations/youtube/services/modules/youtube-metadata.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ActionOrigin } from '@genfeedai/contracts';

const URL = 'https://youtu.be/dQw4w9WgXcQ';
const OWN = { brandId: 'brand-1', externalId: 'UC-own', id: 'credential-1' };
const SECOND = { brandId: 'brand-2', externalId: 'UC-two', id: 'credential-2' };

describe('ClipperYoutubeOwnershipService', () => {
  const findMany = vi.fn();
  const metadata = {
    getVideoMetadata: vi.fn(),
    getVideoMetadataAsChannel: vi.fn(),
    isApiKeyConfigured: vi.fn(),
  };
  const service = new ClipperYoutubeOwnershipService(
    { credential: { findMany } } as unknown as PrismaService,
    metadata as unknown as YoutubeMetadataService,
  );
  const check = (origin = ActionOrigin.UI, url = URL) =>
    runWithActionOrigin({ origin }, () => service.assertOwnVideo(url, 'org-1'));

  beforeEach(() => {
    vi.resetAllMocks();
    findMany.mockResolvedValue([OWN, SECOND]);
    metadata.isApiKeyConfigured.mockReturnValue(true);
    metadata.getVideoMetadata.mockResolvedValue({ channelId: 'UC-own' });
  });

  it('accepts a video on any channel the organization connected', async () => {
    await expect(check()).resolves.toBeUndefined();
    metadata.getVideoMetadata.mockResolvedValue({ channelId: 'UC-two' });
    await expect(check()).resolves.toBeUndefined();
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          isConnected: true,
          isDeleted: false,
          organizationId: 'org-1',
          platform: 'YOUTUBE',
        },
      }),
    );
  });

  it("refuses someone else's video", async () => {
    metadata.getVideoMetadata.mockResolvedValue({ channelId: 'UC-other' });
    await expect(check()).rejects.toThrow(CLIPPER_YOUTUBE_NOT_OWNED_DETAIL);
  });

  it('refuses a link when no channel is connected', async () => {
    findMany.mockResolvedValue([]);
    await expect(check()).rejects.toThrow(
      CLIPPER_YOUTUBE_CHANNEL_REQUIRED_DETAIL,
    );
  });

  it('never matches a channel stored without its YouTube id', async () => {
    findMany.mockResolvedValue([{ ...OWN, externalId: null }]);
    metadata.getVideoMetadata.mockResolvedValue({ title: 'No channel' });
    metadata.getVideoMetadataAsChannel.mockResolvedValue({ title: 'None' });
    await expect(check()).rejects.toThrow(YOUTUBE_SOURCE_UNAVAILABLE_DETAIL);
  });

  it('asks the connected channels when the server cannot read the video', async () => {
    metadata.isApiKeyConfigured.mockReturnValue(false);
    metadata.getVideoMetadataAsChannel
      .mockRejectedValueOnce(new Error('revoked'))
      .mockResolvedValueOnce({ channelId: 'UC-two' });
    await expect(check()).resolves.toBeUndefined();
  });

  it('asks to reconnect when a channel cannot be used', async () => {
    metadata.getVideoMetadata.mockResolvedValue(null);
    metadata.getVideoMetadataAsChannel.mockRejectedValue(new Error('revoked'));
    await expect(check()).rejects.toThrow(CLIPPER_YOUTUBE_RECONNECT_DETAIL);
  });

  it.each([ActionOrigin.API, ActionOrigin.CLI, ActionOrigin.MCP])(
    'refuses an own video from %s without reading anything',
    async (origin) => {
      await expect(check(origin)).rejects.toThrow(
        'YouTube is available only in the Genfeed app',
      );
      expect(findMany).not.toHaveBeenCalled();
      expect(metadata.getVideoMetadata).not.toHaveBeenCalled();
    },
  );

  it('refuses a link that is not a YouTube video', async () => {
    await expect(
      check(ActionOrigin.UI, 'https://attacker.test/watch?v=dQw4w9WgXcQ'),
    ).rejects.toThrow('supported public YouTube');
    expect(findMany).not.toHaveBeenCalled();
  });
});
