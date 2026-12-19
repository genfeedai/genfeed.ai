/** What a credit charge can show for the media it paid for. */
export enum ChargeOutputState {
  /** One output, attached to the activity as `ingredient`. */
  AVAILABLE = 'available',
  /** The output was deleted after it was charged. */
  DELETED = 'deleted',
  /** The charge covers several outputs, so none stands for it. */
  MULTIPLE = 'multiple',
  /** A media charge whose output cannot be found. */
  UNAVAILABLE = 'unavailable',
}
