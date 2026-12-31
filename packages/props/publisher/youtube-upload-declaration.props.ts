export type YouTubeUploadDeclarationProps = {
  isDisabled?: boolean;
  madeForKids?: boolean;
  /** Without it only the notice shows, where the choice is set elsewhere. */
  onMadeForKidsChange?: (madeForKids: boolean) => void;
};
