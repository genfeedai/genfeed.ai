import type { TrendingVideoDocument } from '@api/collections/trends/schemas/trending-video.schema';
import {
  readPlaybackFields,
  TREND_PLAYBACK_RETENTION_MS,
  type TrendPlaybackFields,
} from '@api/collections/trends/services/modules/trend-playback.service';
import { normalizeProviderText } from '@api/helpers/utils/provider-text/provider-text.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { areDerivedMetricsPermitted } from '@genfeedai/contracts/analytics';
import { toPrismaJson } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

/** Separator that cannot appear in a platform id or external id. */
const TREND_KEY_SEPARATOR = '\u0000';

export function trendKey(...parts: string[]): string {
  return parts.join(TREND_KEY_SEPARATOR);
}

/** Drops the scores of a video whose platform does not permit them. */
function readPermittedVideo(
  video: TrendingVideoDocument,
): TrendingVideoDocument {
  if (areDerivedMetricsPermitted(video.platform)) {
    return video;
  }
  const {
    engagementRate: _engagementRate,
    growthRate: _growthRate,
    velocity: _velocity,
    viralityScore: _viralityScore,
    viralScore: _viralScore,
    ...rest
  } = video;
  return rest as TrendingVideoDocument;
}

/**
 * Read a stored trending video row. Rows saved before provider text was
 * normalized still hold escaped emoji; heal them on read until they expire.
 */
export function readStoredTrendingVideo(doc: {
  data: unknown;
  id: string;
}): TrendingVideoDocument & { id: string } {
  const video = readPermittedVideo(doc.data as TrendingVideoDocument);
  return {
    ...video,
    description: normalizeProviderText(video.description),
    hook: normalizeProviderText(video.hook),
    id: doc.id,
    title: normalizeProviderText(video.title),
  };
}

/**
 * A saved playback copy survives a re-scrape, and the scrape restarts its
 * seven days: the video is trending again.
 */
export function indexSavedCopies(
  docs: ReadonlyArray<{ data: unknown }>,
): Map<string, TrendPlaybackFields> {
  const copies = new Map<string, TrendPlaybackFields>();
  for (const doc of docs) {
    const fields = readPlaybackFields(doc.data);
    const data = doc.data as Record<string, unknown>;
    if (
      fields &&
      typeof data.externalId === 'string' &&
      typeof data.platform === 'string'
    ) {
      const key = trendKey(data.platform, data.externalId);
      if (!copies.has(key)) {
        copies.set(key, fields);
      }
    }
  }
  return copies;
}

function renewedCopy(
  copy: TrendPlaybackFields | undefined,
): TrendPlaybackFields | Record<string, never> {
  return copy
    ? { ...copy, playbackExpiresAtMs: Date.now() + TREND_PLAYBACK_RETENTION_MS }
    : {};
}

export const persistViralVideo = traced(
  'persistViralVideo',
  async (
    prisma: PrismaService,
    platform: string,
    video: Record<string, unknown>,
    expiresAt: Date,
    existingVideoIds: Map<string, string>,
    existingPlayback: Map<string, TrendPlaybackFields>,
  ): Promise<void> => {
    const externalId = video.externalId as string | undefined;

    if (!externalId) {
      await prisma.trendingVideo.create({
        data: {
          data: toPrismaJson({
            ...video,
            expiresAt,
            isCurrent: true,
            isDeleted: false,
            lastSeenAt: new Date(),
          }),
          isDeleted: false,
        },
      });
      return;
    }

    const videoKey = trendKey(platform, externalId);
    const matchId = existingVideoIds.get(videoKey);
    const savedCopy = existingPlayback.get(videoKey);
    const dataPayload = {
      ...video,
      ...renewedCopy(savedCopy),
      expiresAt,
      isCurrent: true,
      isDeleted: false,
      lastSeenAt: new Date(),
    };

    if (matchId) {
      await prisma.trendingVideo.update({
        data: { data: toPrismaJson(dataPayload) },
        where: { id: matchId },
      });
      return;
    }

    const created = await prisma.trendingVideo.create({
      data: {
        data: toPrismaJson(dataPayload),
        isDeleted: false,
      },
    });
    // Keep the index authoritative so a key repeated inside this batch
    // updates the row we just created instead of duplicating it.
    if (created.id) {
      existingVideoIds.set(videoKey, created.id);
    }
  },
);
