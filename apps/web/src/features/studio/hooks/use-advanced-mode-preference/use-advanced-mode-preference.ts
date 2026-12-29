'use client';

import { useCurrentUser } from '@genfeedai/contexts/user/user-context/user-context';

export interface UseAdvancedModePreferenceReturn {
  /** The person picks models and settings themselves; otherwise models are Auto. */
  isAdvancedMode: boolean;
  /** The signed-in user's settings have loaded, so `isAdvancedMode` is their saved value. */
  isLoaded: boolean;
}

/**
 * The signed-in user's "Choose models myself" setting. It is changed in
 * Settings → Personal only.
 */
export function useAdvancedModePreference(): UseAdvancedModePreferenceReturn {
  const { currentUser } = useCurrentUser();

  return {
    isAdvancedMode: currentUser?.settings?.isAdvancedMode ?? false,
    isLoaded: Boolean(currentUser?.settings),
  };
}
