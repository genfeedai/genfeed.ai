import type { SchemaFixture } from '@api/seeds/reviewed-provider-rates-seed.types';

/** Published Seedance quotes are for 8 s at 16:9. H3 is priced per second. */
function beatApiVideoInputSchema(endpoint: string, resolutions: string[]) {
  const h3 = endpoint === 'minimax-h3';
  return {
    $id: `beatapi-${endpoint}`,
    type: 'object',
    additionalProperties: false,
    properties: {
      prompt: {
        type: 'string',
        minLength: 1,
        maxLength: endpoint === 'seedance-2-mini' ? 4000 : 5000,
      },
      duration: h3
        ? { type: 'integer', minimum: 4, maximum: 15, default: 5 }
        : { type: 'integer', enum: [8] },
      resolution: {
        type: 'string',
        enum: resolutions,
        default: h3 ? '2K' : '720p',
      },
      aspect_ratio: {
        type: 'string',
        enum: h3 ? ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'] : ['16:9'],
        default: '16:9',
      },
      ...(h3 || endpoint === 'seedance-2-mini'
        ? {}
        : { generate_audio: { type: 'boolean', default: true } }),
    },
    required: ['prompt', 'duration'],
  };
}

export const BEATAPI_VIDEO_INPUTS = {
  'seedance-2': beatApiVideoInputSchema('seedance-2', [
    '480p',
    '720p',
    '1080p',
    '4K',
  ]),
  'seedance-2-fast': beatApiVideoInputSchema('seedance-2-fast', [
    '480p',
    '720p',
  ]),
  'seedance-2-mini': beatApiVideoInputSchema('seedance-2-mini', [
    '480p',
    '720p',
  ]),
  'seedance-2.5': beatApiVideoInputSchema('seedance-2.5', ['480p', '720p']),
  'minimax-h3': beatApiVideoInputSchema('minimax-h3', ['768p', '2K']),
};

// Successful GET /v1/tasks/{id}. All five endpoints use this envelope.
const output = {
  type: 'object',
  required: ['data'],
  properties: {
    data: {
      type: 'object',
      required: ['id', 'status', 'output'],
      properties: {
        id: { type: 'string' },
        status: { const: 'succeeded' },
        output: {
          type: 'object',
          required: ['url'],
          properties: { url: { type: 'string', format: 'uri' } },
        },
      },
    },
  },
};

export const BEATAPI_SCHEMA_FIXTURES: Readonly<Record<string, SchemaFixture>> =
  Object.fromEntries(
    Object.entries(BEATAPI_VIDEO_INPUTS).map(([endpoint, input]) => [
      endpoint,
      {
        schemaFamily: input.$id,
        openapi: {
          openapi: '3.1.0',
          components: { schemas: { Input: input, Output: output } },
        },
      },
    ]),
  );
