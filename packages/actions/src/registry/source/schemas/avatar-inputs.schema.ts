import {
  HEYGEN_AVATAR_ENGINE_MODEL_KEYS,
  HEYGEN_AVATAR_MOTION_EXPRESSIVENESS,
  HEYGEN_AVATAR_MOTION_PROMPT_MAX_LENGTH,
} from '@genfeedai/contracts/constants';

export const AVATAR_MODEL_DESCRIPTION = `Avatar engines: ${Object.values(HEYGEN_AVATAR_ENGINE_MODEL_KEYS).join(', ')}. Avatar V requires a digital twin.`;

export const AVATAR_INPUTS = {
  photoIngredientId: {
    description:
      'Avatar only. Generated or uploaded Library portrait ID. Overrides the saved avatar for this render.',
    type: 'string',
  },
  audioIngredientId: {
    description:
      'Avatar only. Reuse saved Library narration without TTS. Omit prompt, text, topic, isVerbatim and voiceId.',
    type: 'string',
  },
  motion: {
    description:
      'Avatar only. Gesture and expression direction for Avatar 6 or Avatar 6 Turbo.',
    type: 'object',
    additionalProperties: false,
    minProperties: 1,
    properties: {
      expressiveness: {
        type: 'string',
        enum: [...HEYGEN_AVATAR_MOTION_EXPRESSIVENESS],
      },
      prompt: {
        type: 'string',
        minLength: 1,
        maxLength: HEYGEN_AVATAR_MOTION_PROMPT_MAX_LENGTH,
      },
    },
  },
};
