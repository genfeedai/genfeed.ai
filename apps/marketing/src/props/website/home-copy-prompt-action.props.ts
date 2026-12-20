export interface HomeCopyPromptActionProps {
  copy: {
    copied: string;
    errorMessage: string;
    label: string;
    successMessage: string;
  };
  /** The text that lands on the clipboard, built on the server. */
  prompt: string;
  trackingName: string;
}
