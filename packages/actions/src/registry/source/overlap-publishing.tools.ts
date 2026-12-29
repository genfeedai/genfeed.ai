import { CONTENT_LANGUAGES } from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import { TURBO_RUN_CAPTION_BASE_CREDITS } from '@genfeedai/contracts/constants/turbo-run-pricing.constant';
import type { SourceTool } from '../../interfaces/source-tool.interface';

export const OVERLAP_PUBLISHING_TOOLS: SourceTool[] = [
  {
    creditCost: TURBO_RUN_CAPTION_BASE_CREDITS,
    description:
      'Repurpose an existing post into a draft for another channel. Deterministic mode adapts the caption instantly through the channel capability catalog (length, hashtags, links, media compatibility); agent mode rewrites it with the content engine and lands the draft in the review queue (Instagram, X, LinkedIn and TikTok; YouTube is deterministic only). Never publishes or schedules anything.',
    mcpDescription:
      'Create another-channel draft from a post. deterministic instantly adapts caption length/hashtags/links/media via channel rules; agent rewrites via content engine into review queue. YouTube is available only in the Genfeed app. Never publishes/schedules.',
    name: 'repurpose_post',
    parameters: {
      properties: {
        credentialId: {
          description:
            'Optional connected credential ID for the target channel; resolved at scheduling time when omitted.',
          type: 'string',
        },
        mode: {
          description:
            'deterministic = instant rule-based adaptation, no LLM; agent = content-engine rewrite that enters the review queue, for instagram, twitter, linkedin and tiktok only.',
          enum: ['deterministic', 'agent'],
          type: 'string',
        },
        platform: {
          description: 'Target channel to repurpose the post for.',
          enum: ['instagram', 'twitter', 'linkedin', 'tiktok', 'youtube'],
          type: 'string',
        },
        postId: {
          description:
            'ID of the existing post to repurpose. Give this or sourcePostId.',
          type: 'string',
        },
        sourcePostId: {
          description:
            "ID of a post the brand's own connected account published outside Genfeed (an imported own-account post). It is saved as a Genfeed post, with its media copied into the Library, then repurposed. Give this or postId.",
          type: 'string',
        },
      },
      required: ['platform', 'mode'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 1,
    description:
      'Translate an existing post, or the whole thread it belongs to, into other languages. Each language is saved as its own draft on the same channel, linked to the source, with its media. Names, links, mentions and hashtags stay intact. Costs 1 credit per started 2,000 source characters for each language saved. Never publishes or schedules anything.',
    mcpDescription:
      'Translate a post, or its whole thread, into other languages. Saves one linked draft per language on the same channel. 1 credit per started 2,000 source characters per language. Never publishes/schedules.',
    name: 'translate_post',
    parameters: {
      properties: {
        languages: {
          description: 'Languages to translate into, as ISO 639-1 codes.',
          items: { enum: [...CONTENT_LANGUAGES], type: 'string' },
          type: 'array',
        },
        postId: {
          description: 'ID of the existing post to translate.',
          type: 'string',
        },
      },
      required: ['postId', 'languages'],
      type: 'object',
    },
    requiredRole: 'user',
  },
];
