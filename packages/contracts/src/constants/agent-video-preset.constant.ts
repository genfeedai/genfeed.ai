/** Most videos an agent may create for one brand in one local day. */
export const MAX_AGENT_VIDEOS_PER_DAY = 5;

/**
 * The visual styles an agent's daily videos can follow. Each direction is sent
 * to the video model ahead of the post copy.
 */
export const AGENT_VIDEO_PRESET_DIRECTIONS = {
  cinematic:
    'Cinematic short: one strong subject, slow deliberate camera movement, natural light and shallow depth of field.',
  news_explainer:
    'News explainer: open on the single most important fact, then show what it means in clear, literal scenes. Steady pacing, no invented logos, numbers or quotes.',
  product_demo:
    'Product demonstration: show the product in use, close on the action and its result. Clean setting, steady camera.',
  ugc: 'User-generated style: handheld phone footage of an everyday person in a real setting, speaking or acting naturally to camera. Unpolished and unscripted.',
} as const;

export type AgentVideoPreset = keyof typeof AGENT_VIDEO_PRESET_DIRECTIONS;

export const AGENT_VIDEO_PRESETS = Object.keys(
  AGENT_VIDEO_PRESET_DIRECTIONS,
) as AgentVideoPreset[];
