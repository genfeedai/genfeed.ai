export interface CompleteOnboardingOptions {
  /**
   * Land on the Posts library filtered to drafts instead of the workspace, for
   * a person who just reviewed first drafts and has nothing else to open.
   */
  isLandingOnDrafts?: boolean;
  /**
   * The member already saw the first payment in the onboarding and chose to
   * look around first: land in the workspace, not on the plan choice again.
   */
  isPlanChoiceSeen?: boolean;
}
