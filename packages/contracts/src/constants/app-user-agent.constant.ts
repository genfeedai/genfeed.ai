/**
 * How Genfeed's own apps name themselves when they sign in. The server keeps
 * this on the session, and the list of signed-in devices reads it back.
 */
export const APP_USER_AGENT = {
  CLI: 'Genfeed CLI',
  /** Followed by the kind of computer, never its hostname. */
  DESKTOP: 'Genfeed Desktop on ',
  /** Followed by the phone's model. */
  PHONE: 'Genfeed app on ',
} as const;
