import type { SourceTool } from '../../../interfaces/source-tool.interface';

const SCENE_SCHEMA = {
  properties: {
    description: {
      description: 'What the scene shows, in a sentence.',
      type: 'string',
    },
    durationSeconds: {
      description: 'How long the scene runs, in seconds.',
      type: 'number',
    },
    title: { description: 'A short name for the scene.', type: 'string' },
  },
  required: ['title'],
  type: 'object',
} as const;

export const AGENT_BRIEF_TOOLS: SourceTool[] = [
  {
    creditCost: 0,
    description:
      'Show the brief for a video or image before anything is generated: the hook, the scenes with their timing, the length, the format, the reference if there is one, and the rules the approved brand kit sets, with the kit revision. It generates nothing. The person presses Generate versions, Generate one or Edit brief on the card, so wait for that. Call it before every video or image request. When the reference is one of this organization’s own videos, the scenes are read from that video and replace the ones you pass, so the brief keeps its scene count and timing; that read costs 2 workspace credits once per video and nothing again.',
    name: 'propose_brief',
    parameters: {
      properties: {
        aspectRatio: {
          description: 'For example 9:16, 1:1 or 16:9.',
          type: 'string',
        },
        brandId: {
          description:
            "Brand to read the kit from. Omit to use the thread's brand.",
          type: 'string',
        },
        format: {
          description: 'What the brief makes. Defaults to video.',
          enum: ['video', 'image'],
          type: 'string',
        },
        hook: {
          description: 'The opening line or idea that makes someone stop.',
          type: 'string',
        },
        lengthSeconds: {
          description: 'Total length in seconds. Omit for an image.',
          type: 'number',
        },
        reference: {
          description:
            'The post picked as the reference, by id. Never pass its caption or words. An own video post is read for its scenes.',
          properties: {
            id: { type: 'string' },
            source: { enum: ['own', 'outlier'], type: 'string' },
            title: { type: 'string' },
          },
          required: ['id', 'source'],
          type: 'object',
        },
        scenes: {
          description: 'The scenes in order, one to eight.',
          items: SCENE_SCHEMA,
          type: 'array',
        },
        style: {
          description:
            'The look the person named or picked, in a few words: a Look, a preset, a genre, an art style or the style terms of the post they chose. Pass "none" when they want their own words unchanged, want one quick result, or passed over the looks already shown. Omit it only when no look was named: the card then offers looks from the brand\'s own posts. Pass it again whenever you show the brief again.',
          type: 'string',
        },
        versionCount: {
          default: 3,
          description:
            'How many versions Generate versions makes, one to four.',
          type: 'number',
        },
      },
      required: ['hook', 'scenes'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Show the versions of a brief as one card after you made them: one tile per version with its own progress, a preview when it is done, why it is on brand, and the follow-up buttons. Make each version first with its own generate (media) call, then pass the brief id and the asset ids. It generates nothing and reads only assets of this organization. Read-only.',
    name: 'show_versions',
    parameters: {
      properties: {
        assetIds: {
          description:
            'The asset ids the generate calls returned, one to four.',
          items: { type: 'string' },
          type: 'array',
        },
        briefId: {
          description: 'The id propose_brief returned.',
          type: 'string',
        },
        referenceId: {
          description: 'The reference the versions were made from, if any.',
          type: 'string',
        },
        round: {
          default: 1,
          description:
            '1 for the first versions, 2 after Generate more, and so on.',
          type: 'number',
        },
      },
      required: ['briefId', 'assetIds'],
      type: 'object',
    },
    requiredRole: 'user',
  },
];
