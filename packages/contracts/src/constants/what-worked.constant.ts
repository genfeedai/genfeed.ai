/**
 * "What worked": the brand's own best posts for a format, and the strongest
 * outliers in its niche, shown as a card the person picks a reference from.
 * The in-app card, the local-turn card and the MCP card all send the same
 * prompts, so a pick means the same thing wherever it is made.
 */

export const WHAT_WORKED_SOURCES = ['own', 'outlier'] as const;

export type WhatWorkedSource = (typeof WHAT_WORKED_SOURCES)[number];

/** The format a read narrows to. Omitted means any. */
export const WHAT_WORKED_FORMATS = ['image', 'video'] as const;

export type WhatWorkedFormat = (typeof WHAT_WORKED_FORMATS)[number];

/** The windows a read can look back over, in days. */
export const WHAT_WORKED_PERIOD_DAYS = [7, 30, 90] as const;

export const WHAT_WORKED_DEFAULT_PERIOD_DAYS = 30;

export const WHAT_WORKED_MAX_ITEMS = 5;

export interface WhatWorkedReferencePick {
  /** The post id, or the outlier library id. */
  id: string;
  source: WhatWorkedSource;
}

/** An id that is safe to put in a prompt: no spaces, quotes or markup. */
const WHAT_WORKED_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function isWhatWorkedId(value: unknown): value is string {
  return typeof value === 'string' && WHAT_WORKED_ID_PATTERN.test(value);
}

function describePick(pick: WhatWorkedReferencePick): string {
  return pick.source === 'own'
    ? `my post ${pick.id}`
    : `the outlier post ${pick.id} from the outlier library`;
}

/**
 * The prompt a "Use as reference" button sends. It names the pick by id only:
 * a caption comes from a stranger's post and never goes into a prompt. Empty
 * when the id is not one a prompt may carry.
 */
export function buildWhatWorkedReferencePrompt(
  pick: WhatWorkedReferencePick,
): string {
  if (!isWhatWorkedId(pick.id)) return '';
  return `Use ${describePick(pick)} as the reference for what we make next. Tell me what you will take from it, its hook, pacing and structure, then carry on. Do not copy its footage or words.`;
}

/** The prompt an "Analyze" button sends. Names the pick by id only, as above. */
export function buildWhatWorkedAnalyzePrompt(
  pick: WhatWorkedReferencePick,
): string {
  if (!isWhatWorkedId(pick.id)) return '';
  return `Analyze ${describePick(pick)}. Using its numbers, caption and cover from the result above, tell me why it worked: its hook, format and timing, and what we could learn from it. Say what you cannot see. Do not create anything yet.`;
}

/** What the empty state's button sends: carry on with no reference. */
export const WHAT_WORKED_CONTINUE_WITHOUT_PROMPT =
  'Carry on without a reference. Use the brand kit and the brief only.';

export const WHAT_WORKED_CONTINUE_WITHOUT_LABEL =
  'Continue without a reference';

export const WHAT_WORKED_REFERENCE_LABEL = 'Use as reference';

export const WHAT_WORKED_ANALYZE_LABEL = 'Analyze';

/**
 * The rule every agent surface that creates content over MCP carries: the MCP
 * server instructions and the Desktop prompt use this sentence word for word,
 * and the public playbook (`genfeedai/agent`, `skills/genfeed/SKILL.md`)
 * carries it too. A test keeps the two in this repository in step with it.
 */
export const WHAT_WORKED_AGENT_INSTRUCTION =
  "Before you create a video or image and the person has not named a reference, call get_insights(action=worked) with the format and show what it returns: their own best recent posts and the strongest outliers, each with its numbers. Let the person pick one as the reference. When it finds nothing, say so and offer to continue without a reference. Never copy a reference's footage or words.";
