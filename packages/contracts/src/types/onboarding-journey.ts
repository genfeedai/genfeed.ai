import { getConnectorsLandingPath } from '../constants/connectors-modal.constant';
import type { OnboardingAnswerFieldId } from '../interfaces/onboarding/onboarding-answers.interface';
import type {
  IOnboardingJourneyMissionDefinition,
  OnboardingJourneyMissionId,
} from '../interfaces/onboarding/onboarding-journey.interface';

export type {
  IOnboardingJourneyMissionDefinition,
  IOnboardingJourneyMissionState,
  OnboardingJourneyMissionId,
} from '../interfaces/onboarding/onboarding-journey.interface';

// Kept small on purpose: the ungated grant is what signup farming harvests.
// Most onboarding value sits behind connecting a real social account and
// publishing, which a throwaway inbox cannot fake cheaply (#4632).
export const ONBOARDING_SIGNUP_GIFT_CREDITS = 25;

/**
 * Granted once per user against a verified card (`cardKey`). It stacks on
 * the signup gift: together they fund the 3-day free trial
 * (`FREE_TRIAL_DURATION_MS`), after which unspent free credits expire for an
 * organization that never paid.
 */
export const ONBOARDING_TRIAL_CREDITS = 75;

export const ONBOARDING_JOURNEY_MISSION_ORDER: OnboardingJourneyMissionId[] = [
  'complete_company_info',
  'generate_first_image',
  'connect_social_account',
  'generate_first_video',
  'publish_first_post',
];

export const ONBOARDING_JOURNEY_MISSIONS: IOnboardingJourneyMissionDefinition[] =
  [
    {
      ctaHref: '/onboarding/brand',
      ctaLabel: 'Continue onboarding',
      description:
        'Tell the agent what you create so it can build your brand profile and generate a relevant first image.',
      id: 'complete_company_info',
      label: 'Complete company info',
      rewardCredits: 25,
      selfHostedCtaHref: '/onboarding/brand',
      whyItMatters:
        'Better company context gives Genfeed better prompts, voice, and visual direction.',
    },
    {
      ctaHref: getConnectorsLandingPath('agents'),
      ctaLabel: 'Connect Agent',
      description:
        'Ask your agent for your first image, made from the brand context you just shared.',
      id: 'generate_first_image',
      label: 'Generate your first image',
      rewardCredits: 15,
      selfHostedCtaHref: getConnectorsLandingPath('api-keys'),
      whyItMatters:
        'Your first image proves the workflow works and gives the agent a concrete artifact to build on.',
    },
    {
      ctaHref: getConnectorsLandingPath('socials'),
      ctaLabel: 'Connect channels',
      description:
        'Connect your first social account so Genfeed can tailor content to real channels.',
      id: 'connect_social_account',
      label: 'Connect a social account',
      rewardCredits: 45,
      // Channels follow the brand selected in the top bar, so the flat path
      // canonicalizes onto that brand's agent conversation.
      selfHostedCtaHref: getConnectorsLandingPath('socials'),
      whyItMatters:
        'Connected channels unlock platform-aware workflows and publishing.',
    },
    {
      ctaHref: getConnectorsLandingPath('agents'),
      ctaLabel: 'Connect Agent',
      description:
        'Ask your agent for your first video to unlock richer content creation.',
      id: 'generate_first_video',
      label: 'Generate your first video',
      rewardCredits: 20,
      selfHostedCtaHref: getConnectorsLandingPath('api-keys'),
      whyItMatters:
        'Video is a higher-value content path and a stronger activation milestone.',
    },
    {
      ctaHref: getConnectorsLandingPath('agents'),
      ctaLabel: 'Connect Agent',
      description:
        'Publish your first post to complete the journey and claim the final reward.',
      id: 'publish_first_post',
      label: 'Publish your first post',
      rewardCredits: 70,
      selfHostedCtaHref: getConnectorsLandingPath('agents'),
      whyItMatters:
        'Publishing closes the loop from setup to real output and proves time-to-value.',
    },
  ];

export function resolveMissionCtaHref(
  definition: IOnboardingJourneyMissionDefinition,
  options: { isSelfHosted: boolean },
): string {
  return options.isSelfHosted
    ? definition.selfHostedCtaHref
    : definition.ctaHref;
}

export const ONBOARDING_JOURNEY_TOTAL_CREDITS =
  ONBOARDING_JOURNEY_MISSIONS.reduce(
    (total, mission) => total + mission.rewardCredits,
    0,
  );

/** Onboarding button cards in the order the agent asks them. */
export const ONBOARDING_ANSWER_FIELD_IDS: readonly OnboardingAnswerFieldId[] = [
  'goals',
  'audience',
  'offer',
  'competitors',
  'platforms',
  'tone',
  'cadence',
];

/** Granted once per brand per answered card; never for a skip. */
export const ONBOARDING_ANSWER_REWARD_CREDITS = 5;

export const ONBOARDING_ANSWER_TOTAL_CREDITS =
  ONBOARDING_ANSWER_FIELD_IDS.length * ONBOARDING_ANSWER_REWARD_CREDITS;

/** Free credits on hand once onboarding is finished or skipped. */
export const ONBOARDING_STARTER_CREDITS =
  ONBOARDING_SIGNUP_GIFT_CREDITS + ONBOARDING_TRIAL_CREDITS;

export const ONBOARDING_TOTAL_VISIBLE_CREDITS =
  ONBOARDING_STARTER_CREDITS +
  ONBOARDING_ANSWER_TOTAL_CREDITS +
  ONBOARDING_JOURNEY_TOTAL_CREDITS;
