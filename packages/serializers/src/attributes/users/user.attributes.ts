import { createEntityAttributes } from '@genfeedai/helpers';

export const userAttributes = createEntityAttributes([
  'settings',
  'signupAttribution',
  'handle',
  'name',
  'firstName',
  'lastName',
  'email',
  'lastActiveAt',
  'avatar',
  'platformRole',
  'banned',
  'banReason',
  'banExpires',
  'deletionRequestedAt',
  'isOnboardingCompleted',
  'onboardingStartedAt',
  'onboardingCompletedAt',
  'onboardingType',
  'onboardingStepsCompleted',
]);
