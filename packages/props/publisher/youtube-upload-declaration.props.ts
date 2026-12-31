export type YouTubeUploadDeclarationProps = {
  isDisabled?: boolean;
  /** Undefined until the person picks an answer. */
  madeForKids?: boolean;
  /** Without it only the notice shows, where the choice is set elsewhere. */
  onMadeForKidsChange?: (madeForKids: boolean) => void;
};
