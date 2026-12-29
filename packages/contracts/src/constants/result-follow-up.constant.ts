/**
 * The buttons under a finished image or video: the same in the app, on a local
 * runtime and over MCP. A button sends its prompt in the conversation; it opens
 * no other screen. "Use this" accepts the result, so it comes back as a post
 * that is ready to schedule. Scheduling still ends at the approval card.
 */

export const RESULT_FOLLOW_UP_IDS = [
  'use',
  'variations',
  'animate',
  'draft',
] as const;

export type ResultFollowUpId = (typeof RESULT_FOLLOW_UP_IDS)[number];

export type ResultFollowUpMediaKind = 'image' | 'video';

export interface ResultFollowUp {
  id: ResultFollowUpId;
  /** A verb, or a verb and a noun. */
  label: string;
  prompt: string;
}

/** An id that is safe to put in a prompt: no spaces, quotes or markup. */
const RESULT_ASSET_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function isResultAssetId(value: unknown): value is string {
  return typeof value === 'string' && RESULT_ASSET_ID_PATTERN.test(value);
}

/**
 * The follow-ups that apply to a finished result: an image can be animated,
 * a video cannot. Empty when the asset id is not one a prompt may carry.
 */
export function buildResultFollowUps(
  kind: ResultFollowUpMediaKind,
  assetId: string,
): ResultFollowUp[] {
  if (!isResultAssetId(assetId)) return [];
  const subject = `this ${kind} (asset ${assetId})`;
  const all: ResultFollowUp[] = [
    {
      id: 'use',
      label: 'Use this',
      prompt: `Use ${subject}. If we were making it for something else here, carry on with that. Otherwise get it ready to post: write the copy in the brand's voice for each connected channel, recommend the channels and a time, and show me the approval card. Do not schedule anything until I approve it.`,
    },
    {
      id: 'variations',
      label: 'Make variations',
      prompt: `Make three variations of ${subject}. Keep the subject, style and brand.`,
    },
    {
      id: 'animate',
      label: 'Animate',
      prompt: `Animate ${subject} into a short video.`,
    },
    {
      id: 'draft',
      label: 'Save draft',
      prompt: `Save ${subject} as a draft post. Ask me which channel it is for if you need to.`,
    },
  ];
  return all.filter(
    (followUp) => kind === 'image' || followUp.id !== 'animate',
  );
}
