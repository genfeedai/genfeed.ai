import { AD_MULTIPLIER_MAX_VERSIONS } from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import { CONTENT_LANGUAGES } from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import type { SourceTool } from '../../../interfaces/source-tool.interface';

/**
 * Versions of one ad or video (#7928): avatars x languages. One free tool for
 * quotes, progress and picks, and one that starts an accepted quote.
 */
const id = { type: 'string', minLength: 1, maxLength: 255 };
const selection = {
  type: 'object',
  additionalProperties: false,
  description: `What to make: every chosen person in every chosen language, at most ${AD_MULTIPLIER_MAX_VERSIONS} versions. A new person is also made in the original language.`,
  properties: {
    sourceVideoId: {
      ...id,
      maxLength: 100,
      description:
        'The finished Library video to start from, from get_assets. Only an ad the brand owns or may reuse.',
    },
    avatars: {
      type: 'array',
      maxItems: AD_MULTIPLIER_MAX_VERSIONS,
      description:
        'The people to put in the video, each one once. Empty for languages only.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          imageId: {
            ...id,
            maxLength: 100,
            description: 'Library picture of the person.',
          },
          voiceId: {
            ...id,
            maxLength: 100,
            description:
              'Optional voice for this person, from get_assets type voice. Omit it to keep the voice of the original. Needs a video with sound.',
          },
        },
        required: ['imageId'],
      },
    },
    hasOriginalPerson: {
      type: 'boolean',
      description:
        'Whether the person already in the video is also made in the chosen languages.',
    },
    languages: {
      type: 'array',
      maxItems: AD_MULTIPLIER_MAX_VERSIONS,
      uniqueItems: true,
      items: { type: 'string', enum: [...CONTENT_LANGUAGES] },
      description:
        'Languages to translate into, without the one already spoken. Empty for new people only.',
    },
    changes: {
      type: 'array',
      maxItems: 3,
      description:
        'Optional: other changes made to every version with a new person.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          kind: { type: 'string', enum: ['product', 'clothing', 'setting'] },
          instruction: { type: 'string', minLength: 1, maxLength: 500 },
          imageId: {
            ...id,
            maxLength: 100,
            description: 'Optional Library picture to follow.',
          },
        },
        required: ['kind', 'instruction'],
      },
    },
    modelKey: {
      ...id,
      description:
        'Optional video model. Omit it to use the model that made the original, or one that can edit it.',
    },
  },
  required: ['sourceVideoId', 'avatars', 'hasOriginalPerson', 'languages'],
};

export const MCP_AD_VERSIONS_TOOLS: SourceTool[] = [
  {
    name: 'ad_versions',
    description:
      'Make versions of a winning ad or any finished video in other languages and with other people, and compare them with the original. quote prices a selection: the credits of each version, the total, the video model and why it was picked, and the inputHash that start_ad_versions needs. list finds the earlier runs of a video. get collects what finished and shows every version with its state and Library asset id; repeat it until none is pending or submitted. keep marks or unmarks a finished version as a pick. A new person keeps the original voice unless you pass a voiceId. On Genfeed Cloud, languages and new voices cost no credits: they run on the translation and voice accounts the customer connected, and the quote is refused without one. Never charges credits, posts or changes an ad account.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['quote', 'list', 'get', 'keep'] },
        brandId: id,
        selection,
        sourceVideoId: {
          ...id,
          maxLength: 100,
          description: 'list only: the original video.',
        },
        runId: { ...id, description: 'get and keep.' },
        versionId: {
          ...id,
          description: 'keep only: the version id from get.',
        },
        isKept: {
          type: 'boolean',
          description: 'keep only: true to pick the version, false to undo.',
        },
      },
      required: ['action', 'brandId'],
    },
    creditCost: 0,
    requiredRole: 'user',
  },
  {
    name: 'start_ad_versions',
    description:
      'Spend credits on ad versions after the person accepts the price from ad_versions quote. start makes a quoted selection: pass the same selection and its inputHash; a changed video, model or price is refused. retry makes one version again: pass the credits the person accepted, and a changed price is refused with the new one. A version that fails is refunded. Then call ad_versions get until every version is ready or failed.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['start', 'retry'] },
        brandId: id,
        selection,
        inputHash: {
          type: 'string',
          minLength: 64,
          maxLength: 64,
          description: 'start only: inputHash from the accepted quote.',
        },
        clientRequestId: {
          type: 'string',
          format: 'uuid',
          description:
            'start only: a new UUID for this run. Send the same one to repeat a request without paying twice.',
        },
        runId: { ...id, description: 'retry only.' },
        versionId: {
          ...id,
          description: 'retry only: the version id from ad_versions get.',
        },
        credits: {
          type: 'number',
          minimum: 0,
          description: 'retry only: the price the person accepted.',
        },
      },
      required: ['action', 'brandId'],
    },
    creditCost: 0,
    requiredRole: 'user',
  },
];
