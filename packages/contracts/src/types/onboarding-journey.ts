import { getSettingsLandingPath } from '../constants/settings-modal.constant';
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
      ctaHref: getSettingsLandingPath('organization/agent-connections'),
      ctaLabel: 'Connect Agent',
      description:
        'Ask your agent for your first image, made from the brand context you just shared.',
      id: 'generate_first_image',
      label: 'Generate your first image',
      rewardCredits: 15,
      selfHostedCtaHref: getSettingsLandingPath('organization/api-keys'),
      whyItMatters:
        'Your first image proves the workflow works and gives the agent a concrete artifact to build on.',
    },
    {
      ctaHref: getSettingsLandingPath('brand/accounts'),
      ctaLabel: 'Connect channels',
      description:
        'Connect your first social account so Genfeed can tailor content to real channels.',
      id: 'connect_social_account',
      label: 'Connect a social account',
      rewardCredits: 45,
      // Channels follow the brand selected in the top bar, so the flat path
      // canonicalizes onto that brand's agent conversation.
      selfHostedCtaHref: getSettingsLandingPath('brand/accounts'),
      whyItMatters:
        'Connected channels unlock platform-aware workflows and publishing.',
    },
    {
      ctaHref: getSettingsLandingPath('organization/agent-connections'),
      ctaLabel: 'Connect Agent',
      description:
        'Ask your agent for your first video to unlock richer content creation.',
      id: 'generate_first_video',
      label: 'Generate your first video',
      rewardCredits: 20,
      selfHostedCtaHref: getSettingsLandingPath('organization/api-keys'),
      whyItMatters:
        'Video is a higher-value content path and a stronger activation milestone.',
    },
    {
      ctaHref: getSettingsLandingPath('organization/agent-connections'),
      ctaLabel: 'Connect Agent',
      description:
        'Publish your first post to complete the journey and claim the final reward.',
      id: 'publish_first_post',
      label: 'Publish your first post',
      rewardCredits: 70,
      selfHostedCtaHref: getSettingsLandingPath(
        'organization/agent-connections',
      ),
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
