import type { SchemaFixture } from '@api/seeds/reviewed-provider-rates-seed.types';
import type { Prisma } from '@genfeedai/prisma';

/**
 * Provider schemas for the Higgsfield rate-sheet entries. No scanner observes
 * a Higgsfield schema, so these mirror the wire shapes in
 * `higgsfield.interface.ts`.
 */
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

function higgsfieldFixture(
  schemaFamily: string,
  input: Prisma.InputJsonObject,
  output: Prisma.InputJsonObject,
): SchemaFixture {
  return {
    schemaFamily,
    openapi: {
      openapi: '3.1.0',
      components: { schemas: { Input: input, Output: output } },
    },
  };
}

export const HIGGSFIELD_SCHEMA_FIXTURES: Readonly<
  Record<string, SchemaFixture>
> = {
  'higgsfield/genjutsu/motion-transfer/v1.0': higgsfieldFixture(
    'higgsfield-genjutsu-motion-transfer',
    {
      type: 'object',
      required: ['image_urls', 'prompt', 'resolution', 'video_url'],
      properties: {
        image_urls: { type: 'array', items: { type: 'string', format: 'uri' } },
        prompt: { type: 'string' },
        resolution: { type: 'string', enum: ['480p', '720p', '1080p'] },
        video_url: { type: 'string', format: 'uri' },
      },
    },
    higgsfieldOutput({ video: MEDIA_REF }),
  ),
  'higgsfield-ai/soul/v2/standard': higgsfieldFixture(
    'higgsfield-soul-v2',
    {
      type: 'object',
      required: ['prompt', 'aspect_ratio', 'resolution', 'batch_size'],
      properties: {
        prompt: { type: 'string' },
        aspect_ratio: { type: 'string' },
        resolution: { type: 'string', enum: ['720p', '1080p'] },
        batch_size: { type: 'integer', enum: [1, 4] },
        style_id: { type: 'string' },
        enhance_prompt: { type: 'boolean' },
        seed: { type: 'integer' },
      },
    },
    higgsfieldOutput({ images: { type: 'array', items: MEDIA_REF } }),
  ),
};
