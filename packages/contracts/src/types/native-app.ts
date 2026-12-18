/**
 * Native app vocabulary (#5502), kept in a leaf module so the app catalog
 * constants and their interfaces can both use it without importing each other.
 * Consumers import these through `constants/native-apps.constant`.
 */
export const NATIVE_SECONDARY_APP_IDS = [
  'playground',
  'newsletter',
  'storyboard',
  'turbo',
  'motion',
  'clipper',
  'editor',
  'automation',
  'ads',
] as const;

export type NativeSecondaryAppId = (typeof NATIVE_SECONDARY_APP_IDS)[number];

export type NativeAppContextualEntry = 'edit' | 'clip';
