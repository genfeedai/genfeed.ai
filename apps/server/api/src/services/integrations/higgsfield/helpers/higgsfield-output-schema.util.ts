import type { Prisma } from '@genfeedai/prisma';

const MEDIA_REF = {
  type: 'object',
  required: ['url'],
  properties: { url: { type: 'string', format: 'uri' } },
};

/** Submit and status share one envelope; only the media field differs. */
function higgsfieldOutput(
  media: Prisma.InputJsonObject,
): Prisma.InputJsonObject {
  return {
    type: 'object',
    required: ['request_id', 'status'],
    properties: {
      request_id: { type: 'string' },
      status: {
        type: 'string',
        enum: [
          'queued',
          'in_progress',
          'completed',
          'failed',
          'nsfw',
          'canceled',
        ],
      },
      ...media,
    },
  };
}

/** What a finished video request answers with. */
export const HIGGSFIELD_VIDEO_OUTPUT = higgsfieldOutput({ video: MEDIA_REF });

/** What a finished image request answers with. */
export const HIGGSFIELD_IMAGE_OUTPUT = higgsfieldOutput({
  images: { type: 'array', items: MEDIA_REF },
});
