import { useOptionalUser } from '@genfeedai/contexts/user/user-context/user-context';

/**
 * Whether the person turned on "Choose models myself" in their settings.
 * Otherwise the agent picks the model and no model picker is shown.
 */
export function useIsChoosingModels(): boolean {
  return useOptionalUser()?.currentUser?.settings?.isAdvancedMode ?? false;
}
