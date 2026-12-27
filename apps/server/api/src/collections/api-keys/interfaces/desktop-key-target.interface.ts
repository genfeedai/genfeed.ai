/** Where the key of a Genfeed Desktop sign-in acts on a route that says so. */
export type DesktopKeyTarget =
  | { organization: 'current' }
  | { organization: 'thread'; threadId: string };
