import { MAX_CHARACTER_REFERENCES } from '@genfeedai/contracts/constants';
import type { SourceTool } from '../../../interfaces/source-tool.interface';

const PICTURE_REMOVAL_CONFIRMED_PROPERTY = {
  description:
    'Set true only after the person has explicitly agreed, in this conversation, to remove this exact picture from this character. Without it nothing is removed and the call returns what to confirm.',
  type: 'boolean',
} as const;

const CHARACTER_ID_PROPERTY = {
  type: 'string',
  minLength: 1,
  description: 'Character id from get_assets type character',
} as const;

const CHARACTER_BRAND_ID_PROPERTY = {
  type: 'string',
  description:
    'Brand to act in; the character must be available to it. Required when the organization has more than one brand.',
} as const;

/** Characters of a brand and their ordered reference pictures. */
export const MCP_CHARACTER_TOOLS: SourceTool[] = [
  {
    creditCost: 0,
    description:
      "Save a Library image as a character (a reference) of the brand, so it shows under References and @handle mentions use it in generation. The image is the character's primary reference: a character sheet or a clear photo of the person, already in the brand's Library (upload it first with upload_media). Costs no credits. The image must be a completed image of this brand. The handle is 2 to 32 lowercase letters, digits, hyphens or underscores and must be unique among the brand's characters. Afterwards read back with get_assets type character.",
    mcpDescription:
      'Save a completed Library image of the brand as a character (reference) with a handle and label. Free. Read back with get_assets type character.',
    name: 'save_character',
    requiredRole: 'user',
    parameters: {
      type: 'object',
      required: ['assetId', 'handle', 'label'],
      properties: {
        assetId: {
          type: 'string',
          minLength: 1,
          description:
            'Library image (ingredient) id from get_assets or upload_media: the character sheet or photo',
        },
        brandId: {
          type: 'string',
          description:
            'Brand that owns the character and the image. Required when the organization has more than one brand.',
        },
        handle: {
          type: 'string',
          minLength: 2,
          maxLength: 32,
          pattern: '^[a-z0-9_-]{2,32}$',
          description:
            'Unique handle used to mention the character, for example vincent',
        },
        label: {
          type: 'string',
          minLength: 1,
          maxLength: 120,
          description: 'Display name, for example Vincent',
        },
      },
    },
  },
  {
    creditCost: 0,
    description: `Add Library images to a character's reference pictures, after the ones it has, in the order given. Generation uses every picture; the first one is the primary. Each image must be a completed image in the Library of the brand you act in. Images the character already has are skipped, and a character holds at most ${MAX_CHARACTER_REFERENCES} pictures: a call that would pass that adds nothing. Characters another organization granted to yours are use-only. Costs no credits. Returns pictureAssetIds, the new order.`,
    mcpDescription: `Add completed Library images of the brand to a character, after its current pictures (at most ${MAX_CHARACTER_REFERENCES} in all). Free. Returns the new order.`,
    name: 'add_character_pictures',
    requiredRole: 'user',
    parameters: {
      type: 'object',
      required: ['characterId', 'assetIds'],
      properties: {
        characterId: CHARACTER_ID_PROPERTY,
        assetIds: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_CHARACTER_REFERENCES,
          items: { type: 'string', minLength: 1 },
          description: 'Library image ids from get_assets, in order',
        },
        brandId: CHARACTER_BRAND_ID_PROPERTY,
      },
    },
  },
  {
    creditCost: 0,
    description:
      "Put a character's reference pictures in a new order. List every current picture exactly once; the first becomes the primary picture. A list that leaves one out, repeats one or names another image changes nothing. Characters another organization granted to yours are use-only. Costs no credits. Returns pictureAssetIds, the new order.",
    mcpDescription:
      "Reorder a character's pictures: list every current one exactly once; the first becomes the primary. Free. Returns the new order.",
    name: 'reorder_character_pictures',
    requiredRole: 'user',
    parameters: {
      type: 'object',
      required: ['characterId', 'assetIds'],
      properties: {
        characterId: CHARACTER_ID_PROPERTY,
        assetIds: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_CHARACTER_REFERENCES,
          items: { type: 'string', minLength: 1 },
          description:
            'Every id in pictureAssetIds from get_assets type character, in the new order',
        },
        brandId: CHARACTER_BRAND_ID_PROPERTY,
      },
    },
  },
  {
    creditCost: 0,
    description:
      'Remove one reference picture from a character. The image stays in the Library. When it was the primary, the next picture becomes the primary. The last picture cannot be removed: add another first. Characters another organization granted to yours are use-only. Confirm with the person first: the first call removes nothing, and after they agree in this conversation, with the character and picture named, you repeat it with confirmed true. Returns pictureAssetIds, the new order.',
    mcpDescription:
      'Remove one picture from a character; the image stays in the Library and the last picture cannot be removed. First call removes nothing; after the person agrees in this conversation, repeat with confirmed true.',
    name: 'remove_character_picture',
    requiredRole: 'user',
    parameters: {
      type: 'object',
      required: ['characterId', 'assetId'],
      properties: {
        characterId: CHARACTER_ID_PROPERTY,
        assetId: {
          type: 'string',
          minLength: 1,
          description:
            'Picture to remove, from pictureAssetIds of get_assets type character',
        },
        brandId: CHARACTER_BRAND_ID_PROPERTY,
        confirmed: PICTURE_REMOVAL_CONFIRMED_PROPERTY,
      },
    },
  },
];
