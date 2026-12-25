import type { SchemaFixture } from '@api/seeds/reviewed-provider-rates-seed.types';

/**
 * Provider schemas for the HeyGen rate-sheet entries. HeyGen publishes no
 * Replicate-style prediction schema, so the seed carries this hand-written one,
 * limited to the fields we send and read (HeyGen API notes, 2026-10-10).
 */
const SPEECH_OPENAPI: SchemaFixture['openapi'] = {
  components: {
    schemas: {
      Input: {
        properties: {
          expressiveness_boost: {
            description: 'Instant voices only.',
            maximum: 1,
            minimum: 0,
            type: 'number',
          },
          language: { type: 'string' },
          model: { const: 'heygen-voice-1', type: 'string' },
          text: { maxLength: 5000, minLength: 1, type: 'string' },
          voice_id: { type: 'string' },
        },
        required: ['model', 'voice_id', 'text'],
        title: 'Input',
        type: 'object',
      },
      Output: {
        properties: {
          audio_url: { format: 'uri', type: 'string' },
          duration: { type: 'number' },
        },
        required: ['audio_url'],
        title: 'Output',
        type: 'object',
      },
    },
  },
  openapi: '3.1.0',
};

/** The `/v3/videos` result every avatar render reports, its billed duration included. */
const AVATAR_VIDEO_OUTPUT = {
  properties: {
    duration: { type: 'number' },
    status: {
      enum: ['waiting', 'pending', 'processing', 'completed', 'failed'],
      type: 'string',
    },
    video_id: { type: 'string' },
    video_url: { format: 'uri', type: 'string' },
  },
  required: ['video_id'],
  title: 'Output',
  type: 'object',
};

/**
 * Photo animation (`type: image`): one per-second rate and no pricing
 * selector, so the schema declares no `avatar_type` and no `resolution`.
 */
const PHOTO_ANIMATION_OPENAPI: SchemaFixture['openapi'] = {
  components: {
    schemas: {
      Input: {
        properties: {
          aspect_ratio: { enum: ['16:9', '9:16', '1:1'], type: 'string' },
          audio_url: { format: 'uri', type: 'string' },
          duration: {
            description: 'Output seconds HeyGen bills for the clip.',
            minimum: 0,
            type: 'number',
          },
          image: {
            properties: {
              type: { const: 'url', type: 'string' },
              url: { format: 'uri', type: 'string' },
            },
            required: ['type', 'url'],
            type: 'object',
          },
          script: { type: 'string' },
          type: { const: 'image', type: 'string' },
          voice_id: { type: 'string' },
        },
        required: ['type', 'image'],
        title: 'Input',
        type: 'object',
      },
      Output: AVATAR_VIDEO_OUTPUT,
    },
  },
  openapi: '3.1.0',
};

/**
 * The avatar video fields that price a request. HeyGen bills Avatar IV and
 * Avatar V per output second by the look's `avatar_type`, so that selector is
 * the only pricing dimension. `resolution` is deliberately absent: the sheet
 * carries no resolution band, and declaring it would make every quote demand
 * one. `avatar_type` lists only the types with a verified price; `image` and
 * `prompt` stay unpriced and are refused.
 */
function avatarOpenapi(
  avatarTypes: readonly string[],
): SchemaFixture['openapi'] {
  return {
    components: {
      schemas: {
        Input: {
          properties: {
            aspect_ratio: { enum: ['16:9', '9:16', '1:1'], type: 'string' },
            audio_url: { format: 'uri', type: 'string' },
            avatar_id: { type: 'string' },
            avatar_type: { enum: [...avatarTypes], type: 'string' },
            duration: {
              description: 'Output seconds HeyGen bills for the clip.',
              minimum: 0,
              type: 'number',
            },
            script: { type: 'string' },
            voice_id: { type: 'string' },
          },
          required: ['avatar_id', 'avatar_type'],
          title: 'Input',
          type: 'object',
        },
        Output: AVATAR_VIDEO_OUTPUT,
      },
    },
    openapi: '3.1.0',
  };
}

/**
 * Avatar 6 and Avatar 6 Turbo. HeyGen bills both per output second by output
 * `resolution` and not by look type, so `resolution` is the one pricing
 * selector and `avatar_type` is not declared. HeyGen accepts 1080p and 2k for
 * these engines and rejects 720p.
 */
function avatar6Openapi(): SchemaFixture['openapi'] {
  return {
    components: {
      schemas: {
        Input: {
          properties: {
            aspect_ratio: { enum: ['16:9', '9:16', '1:1'], type: 'string' },
            audio_url: { format: 'uri', type: 'string' },
            avatar_id: { type: 'string' },
            duration: {
              description: 'Output seconds HeyGen bills for the clip.',
              minimum: 0,
              type: 'number',
            },
            resolution: { enum: ['1080p', '2k'], type: 'string' },
            script: { type: 'string' },
            voice_id: { type: 'string' },
          },
          required: ['avatar_id', 'resolution'],
          title: 'Input',
          type: 'object',
        },
        Output: AVATAR_VIDEO_OUTPUT,
      },
    },
    openapi: '3.1.0',
  };
}

/**
 * Video translation (`POST /v3/video-translations`): one per-second rate and
 * no pricing selector (all supported languages price identically).
 */
const VIDEO_TRANSLATION_OPENAPI: SchemaFixture['openapi'] = {
  components: {
    schemas: {
      Input: {
        properties: {
          callback_id: { type: 'string' },
          duration: {
            description: 'Clip seconds HeyGen bills for the translation.',
            minimum: 0,
            type: 'number',
          },
          output_languages: {
            items: { type: 'string' },
            minItems: 1,
            type: 'array',
          },
          video: {
            properties: {
              type: { const: 'url', type: 'string' },
              url: { format: 'uri', type: 'string' },
            },
            required: ['type', 'url'],
            type: 'object',
          },
        },
        required: ['output_languages', 'video'],
        title: 'Input',
        type: 'object',
      },
      Output: AVATAR_VIDEO_OUTPUT,
    },
  },
  openapi: '3.1.0',
};

export const HEYGEN_SCHEMA_FIXTURES: Readonly<Record<string, SchemaFixture>> = {
  'heygen/heygen-video-1': {
    schemaFamily: 'heygen-video-v3',
    openapi: {
      openapi: '3.1.0',
      components: {
        schemas: {
          Input: {
            type: 'object',
            required: ['prompt', 'resolution', 'duration'],
            properties: {
              prompt: { type: 'string', minLength: 1, maxLength: 5000 },
              prompt_enhancement: { const: 'disabled', type: 'string' },
              image: { type: 'string', format: 'uri' },
              duration: { type: 'integer', minimum: 5, maximum: 15 },
              resolution: {
                type: 'string',
                enum: ['480p', '768p', '1080p', '2k'],
              },
              aspect_ratio: {
                type: 'string',
                enum: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'],
              },
              seed: { type: 'integer', minimum: 0, maximum: 4294967295 },
            },
          },
          Output: AVATAR_VIDEO_OUTPUT,
        },
      },
    },
  },
  'heygen/avatar': {
    openapi: PHOTO_ANIMATION_OPENAPI,
    schemaFamily: 'heygen-image-v3',
  },
  'heygen/avatar-iv': {
    openapi: avatarOpenapi(['photo_avatar', 'digital_twin', 'studio_avatar']),
    schemaFamily: 'heygen-avatar-v3',
  },
  'heygen/avatar-v': {
    openapi: avatarOpenapi(['digital_twin']),
    schemaFamily: 'heygen-avatar-v3',
  },
  'heygen/heygen-avatar-6': {
    openapi: avatar6Openapi(),
    schemaFamily: 'heygen-avatar-v3',
  },
  'heygen/heygen-avatar-6-turbo': {
    openapi: avatar6Openapi(),
    schemaFamily: 'heygen-avatar-v3',
  },
  'heygen/heygen-voice-1': {
    openapi: SPEECH_OPENAPI,
    schemaFamily: 'heygen-speech-v1',
  },
  'heygen/video-translation': {
    openapi: VIDEO_TRANSLATION_OPENAPI,
    schemaFamily: 'heygen-video-translation-v3',
  },
};
