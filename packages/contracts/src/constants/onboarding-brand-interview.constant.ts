/** Canonical values saved by the button-first onboarding interview. Labels are localized by the client. */
export const ONBOARDING_BRAND_INTERVIEW_OPTIONS = {
  description: ['A software product', 'A service business', 'A creator brand'],
  audience: [
    'Solo founders',
    'Small business owners',
    'Creative professionals',
  ],
  tone: ['Professional', 'Friendly', 'Bold'],
  goals: ['Grow my audience', 'Find customers', 'Build authority'],
  frequency: ['Daily', 'Three times a week', 'Weekly'],
} as const;

export const ONBOARDING_BRAND_INTERVIEW_FIELDS = [
  'description',
  'audience',
  'tone',
  'goals',
  'frequency',
] as const;
export type OnboardingBrandInterviewField =
  (typeof ONBOARDING_BRAND_INTERVIEW_FIELDS)[number];
export const ONBOARDING_BRAND_INTERVIEW_INPUT_LIMIT = 200;

export function isOnboardingBrandInterviewField(
  value: string,
): value is OnboardingBrandInterviewField {
  return ONBOARDING_BRAND_INTERVIEW_FIELDS.some((field) => field === value);
}
