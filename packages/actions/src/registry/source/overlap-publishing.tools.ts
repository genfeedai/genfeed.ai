import { TURBO_RUN_CAPTION_BASE_CREDITS } from '@genfeedai/contracts/constants/turbo-run-pricing.constant';
import type { SourceTool } from '../../interfaces/source-tool.interface';

export const OVERLAP_PUBLISHING_TOOLS: SourceTool[] = [
  {
    creditCost: TURBO_RUN_CAPTION_BASE_CREDITS,
    description:
      'Repurpose an existing post into a draft for another channel. Deterministic mode adapts the caption instantly through the channel capability catalog (length, hashtags, links, media compatibility); agent mode rewrites it with the content engine and lands the draft in the review queue (Instagram, X, LinkedIn and TikTok; YouTube is deterministic only). Never publishes or schedules anything.',
    mcpDescription:
      'Create another-channel draft from a post. deterministic instantly adapts caption length/hashtags/links/media via channel rules; agent rewrites via content engine into review queue (not youtube). Never publishes/schedules.',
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
];
