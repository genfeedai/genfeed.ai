/**
 * The buttons under a finished image or video: the same five in the app, on a
 * local runtime and over MCP. A button sends its prompt in the conversation;
 * it opens no other screen. Scheduling still ends at the approval card, so the
 * prompt asks for the channel and the time and never schedules by itself.
 */

export const RESULT_FOLLOW_UP_IDS = [
  'use',
  'variations',
  'animate',
  'draft',
  'schedule',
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
      prompt: `Use ${subject} as the pick and carry on with it.`,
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
      label: 'Save as draft',
      prompt: `Save ${subject} as a draft post. Ask me which channel it is for if you need to.`,
    },
    {
      id: 'schedule',
      label: 'Schedule',
      prompt: `Schedule ${subject}. Ask me for the channel and the time, then show me the approval card. Do not schedule anything until I approve it.`,
    },
  ];
  return all.filter(
    (followUp) => kind === 'image' || followUp.id !== 'animate',
  );
}
