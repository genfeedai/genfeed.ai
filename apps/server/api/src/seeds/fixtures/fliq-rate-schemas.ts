import {
  FLIQ_SEEDANCE_25_INPUT_SCHEMA,
  FLIQ_SEEDANCE_FAST_INPUT_SCHEMA,
  FLIQ_SEEDANCE_INPUT_SCHEMA,
  FLIQ_SEEDANCE_MINI_INPUT_SCHEMA,
  FLIQ_SEEDREAM_INPUT_SCHEMA,
} from '@api/seeds/model-provider-offers.seed';
import type { SchemaFixture } from '@api/seeds/reviewed-provider-rates-seed.types';
import type { Prisma } from '@genfeedai/prisma';

/**
 * Provider schemas for the Fliq rate-sheet entries. No scanner observes Fliq,
 * so the outputs mirror the responses `FliqService` reads.
 */
const VIDEO_TASK_OUTPUT = {
  type: 'object',
  required: ['status'],
  properties: {
    id: { type: 'string' },
    status: {
      type: 'string',
      enum: [
        'queued',
        'running',
        'succeeded',
        'failed',
        'cancelled',
        'expired',
      ],
    },
    content: {
      type: 'object',
      properties: { video_url: { type: 'string', format: 'uri' } },
    },
  },
};

const IMAGE_OUTPUT = {
  type: 'object',
  required: ['data'],
  properties: {
    data: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        properties: { url: { type: 'string', format: 'uri' } },
      },
    },
  },
};

function fliqFixture(
  input: Prisma.InputJsonObject & { $id: string },
  output: Prisma.InputJsonObject,
): SchemaFixture {
  return {
    schemaFamily: input.$id,
    openapi: {
      openapi: '3.1.0',
      components: { schemas: { Input: input, Output: output } },
    },
  };
}

export const FLIQ_SCHEMA_FIXTURES: Readonly<Record<string, SchemaFixture>> = {
  'dreamina-seedance-2-5-260628': fliqFixture(
    FLIQ_SEEDANCE_25_INPUT_SCHEMA,
    VIDEO_TASK_OUTPUT,
  ),
  'dreamina-seedance-2-0-260128': fliqFixture(
    FLIQ_SEEDANCE_INPUT_SCHEMA,
    VIDEO_TASK_OUTPUT,
  ),
  'dreamina-seedance-2-0-fast-260128': fliqFixture(
    FLIQ_SEEDANCE_FAST_INPUT_SCHEMA,
    VIDEO_TASK_OUTPUT,
  ),
  'dreamina-seedance-2-0-mini-260615': fliqFixture(
    FLIQ_SEEDANCE_MINI_INPUT_SCHEMA,
    VIDEO_TASK_OUTPUT,
  ),
  'dola-seedream-5-5-261028': fliqFixture(
    FLIQ_SEEDREAM_INPUT_SCHEMA,
    IMAGE_OUTPUT,
  ),
};
