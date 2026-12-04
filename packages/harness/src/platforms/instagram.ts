import { CredentialPlatform } from '@genfeedai/contracts';
import { describeChannelHashtagRule } from '@genfeedai/contracts/api-types/contracts/channel-hashtags.contract';
import { getPlatformPreviewLimit } from '@genfeedai/contracts/constants';
import { withRuleMarks } from '../rules';
import type {
  ContentHarnessContribution,
  ContentHarnessInput,
  ContentHarnessPack,
  HarnessRuleMark,
} from '../types';
import { isMotionFormat, matchesPlatform } from './platform-match';

/** The line that starts the first comment when a post is written in one piece. */
export const INSTAGRAM_FIRST_COMMENT_MARKER = 'First comment:';

export function isInstagramPlatform(
  platform: string | null | undefined,
): boolean {
  return matchesPlatform(platform, ['instagram', 'reels']);
}

function buildInstagramPlatformContribution(
  input: ContentHarnessInput,
): ContentHarnessContribution {
  if (!isInstagramPlatform(input.intent.platform)) {
    return {};
  }

  const limit = getPlatformPreviewLimit(CredentialPlatform.INSTAGRAM);

  const captionRule =
    'Write the caption in three to five words: the hook is the caption, and the detail lives in the visual.';
  const foldRule =
    'If the caption runs longer, land the hook in the first 125 characters; that is all a reader sees before "more".';
  const styleDirectives = [
    captionRule,
    foldRule,
    'The caption adds to the visual (context, story, the takeaway); it does not repeat what is already on screen.',
    'For carousels: slide one is the hook, one idea per slide, the last slide gives the next step.',
  ];

  if (isMotionFormat(input.intent.contentType)) {
    styleDirectives.push(
      'For Reels: the hook lands in the first 3 seconds, spoken and as on-screen text; cut fast and end on one clear call to action.',
    );
  }

  const hashtagRule = `Hashtags go in the first comment, not the caption, and each one names something in the post: ${describeChannelHashtagRule(CredentialPlatform.INSTAGRAM)}, never a block of generic tags. When you write the whole post, end it with a line "${INSTAGRAM_FIRST_COMMENT_MARKER}" followed by the hashtags; Genfeed saves that part as the first comment.`;
  const linkRule =
    'Do not write "link in bio" without saying what the link gives the reader.';
  const guardrails = [hashtagRule, linkRule];
  const marks: HarnessRuleMark[] = [
    { kind: 'style', subject: 'caption-length', text: captionRule },
    { kind: 'style', subject: 'caption-length', text: foldRule },
    { kind: 'style', subject: 'hashtags', text: hashtagRule },
    { kind: 'style', subject: 'links', text: linkRule },
  ];

  if (limit) {
    const limitRule = `Stay within ${limit.captionMaxLength} characters for the caption.`;
    guardrails.push(limitRule);
    marks.push({ kind: 'restriction', text: limitRule });
  }

  return withRuleMarks(
    {
      evaluationCriteria: [
        'Instagram fold: does the first line stop the scroll before "more"?',
        'Instagram save and share: is there something worth saving or sending to a friend?',
        'Instagram visual fit: do caption and visual make one idea together?',
      ],
      guardrails,
      styleDirectives,
      systemDirectives: [
        'Optimize for Instagram: saves, shares and watch time beat likes.',
      ],
    },
    marks,
  );
}

/**
 * Platform pack: contributes only when intent.platform is Instagram or Reels.
 * Short runtime form of the `instagram-post`, `instagram-carousel`,
 * `instagram-reel` and `instagram-story` product skills.
 */
export const INSTAGRAM_PLATFORM_HARNESS_PACK: ContentHarnessPack = {
  capabilities: ['platform-instagram', 'evaluation-baseline'],
  contribute: buildInstagramPlatformContribution,
  description:
    'Instagram platform pack: a hook before the caption fold, captions that add to the visual, save and share worth.',
  id: 'platform-instagram',
  surfaces: ['copy'],
  version: '1.0.0',
};
