import {
  bindMuseVideoReferences,
  MUSE_VIDEO_2_TEXT_ENDPOINT,
  measureStoredMuseVideoReferences,
} from '@api/collections/videos/services/muse-video-reference-evidence.util';
import {
  bindSeedanceVideoReferences,
  type SeedanceReferenceQuoteEvidence,
  type SeedanceVideoReferenceEvidence,
  seedanceVideoReferenceLimit,
} from '@api/collections/videos/services/seedance-reference-evidence.util';
import { measureStoredSeedanceVideoReferences } from '@api/collections/videos/services/seedance-reference-measurement.util';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { IngredientCategory } from '@genfeedai/contracts';
import { traced } from '@libs/tracing/traced';

export const measureFalWorkflowVideoReferences = traced(
  'measureFalWorkflowVideoReferences',
  async (args: {
    endpoint: string;
    organizationId: string;
    assetIds: readonly string[];
    prisma: PrismaService;
    getFiles: () => FilesClientService;
  }): Promise<{
    measuredReferences?: SeedanceVideoReferenceEvidence[];
    referenceQuoteEvidence?: SeedanceReferenceQuoteEvidence;
  }> => {
    if (!args.assetIds.length) return {};
    const isMuse = args.endpoint === MUSE_VIDEO_2_TEXT_ENDPOINT;
    const isSeedance = Boolean(seedanceVideoReferenceLimit(args.endpoint));
    if (!isMuse && !isSeedance) return {};

    const reader = {
      files: args.getFiles(),
      findStoredVideo: (id: string, organizationId: string) =>
        args.prisma.ingredient.findFirst({
          select: { s3Key: true },
          where: {
            id,
            organizationId,
            isDeleted: false,
            category: IngredientCategory.VIDEO,
          },
        }),
    };

    if (isMuse) {
      const measuredReferences = await measureStoredMuseVideoReferences(
        reader,
        {
          assetIds: args.assetIds,
          endpoint: args.endpoint,
          organizationId: args.organizationId,
        },
      );
      return {
        measuredReferences,
        referenceQuoteEvidence: bindMuseVideoReferences(
          args.endpoint,
          args.organizationId,
          measuredReferences,
        ),
      };
    }

    const measuredReferences = await measureStoredSeedanceVideoReferences(
      reader,
      {
        assetIds: args.assetIds,
        endpoint: args.endpoint,
        organizationId: args.organizationId,
      },
    );
    return {
      measuredReferences,
      referenceQuoteEvidence: bindSeedanceVideoReferences(
        args.endpoint,
        args.organizationId,
        measuredReferences,
      ),
    };
  },
);

export function assertFalWorkflowReferenceMapping(
  input: Record<string, unknown>,
  images: string[],
  videos: string[],
  endFrameId: string | undefined,
  resolve: (assetId: string) => string,
): void {
  if (
    videos.length > 0 &&
    JSON.stringify(input.video_urls) !== JSON.stringify(videos) &&
    !(videos.length === 1 && input.video_url === videos[0])
  )
    throw new Error('Fal workflow cannot honor its video references');
  if (
    images.length > 1 &&
    JSON.stringify(input.image_urls) !== JSON.stringify(images) &&
    JSON.stringify(input.reference_image_urls) !== JSON.stringify(images)
  )
    throw new Error('Fal workflow cannot honor its image references');
  if (endFrameId && input.end_image_url !== resolve(endFrameId))
    throw new Error('Fal workflow cannot honor its last frame');
  if (
    images.length === 1 &&
    input.image_url !== images[0] &&
    JSON.stringify(input.image_urls) !== JSON.stringify(images) &&
    JSON.stringify(input.reference_image_urls) !== JSON.stringify(images)
  ) {
    throw new Error('Fal workflow cannot honor its first frame');
  }
}
