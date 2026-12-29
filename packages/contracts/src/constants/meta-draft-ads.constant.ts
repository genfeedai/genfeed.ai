/**
 * What a new Meta ad is for. Meta looks for people who buy, as a tracking
 * pixel reports it, or for people who open the link.
 */
export const META_DRAFT_GOALS = ['SALES', 'TRAFFIC'] as const;

export type MetaDraftGoal = (typeof META_DRAFT_GOALS)[number];

export const META_DRAFT_GOAL_LABELS: Record<MetaDraftGoal, string> = {
  SALES: 'Sales',
  TRAFFIC: 'Traffic',
};

/** The most ads one Meta draft makes: every media, headline and text combined. */
export const META_DRAFT_MAX_ADS = 50;

/** The most headlines, and the most texts, one Meta draft takes. */
export const META_DRAFT_MAX_TEXTS = 10;

/**
 * The step a `partial` draft names when the API stopped only to answer in
 * time. Sending the same request again carries on from there.
 */
export const META_DRAFT_TIME_LIMIT_STEP = 'time_limit';

/**
 * Every ad of one draft, in the order and under the names Meta gets them.
 * The review and the API both use this, so what is reviewed is what is made.
 */
export function listMetaDraftAds<TMedia>(
  name: string,
  media: readonly TMedia[],
  headlines: readonly string[],
  bodies: readonly string[],
) {
  return media
    .flatMap((item, mediaIndex) =>
      headlines.flatMap((headline) =>
        bodies.map((body) => ({ body, headline, media: item, mediaIndex })),
      ),
    )
    .map((ad, index) => ({ ...ad, name: `${name} (${index + 1})` }));
}
