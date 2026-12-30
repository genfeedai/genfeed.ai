/** One place the person's Genfeed account is signed in. */
export interface ISignedInDevice {
  /** Set for a web browser. */
  browser?: string;
  id: string;
  /** The device that asked for the list. */
  isCurrent: boolean;
  kind: 'browser' | 'desktop' | 'other' | 'phone';
  /** Precise to about a day. */
  lastUsedAt: string;
  /** What the app called itself, such as "iPhone 17 Pro". */
  name?: string;
  /** Set for a web browser. */
  os?: string;
  signedInAt: string;
}
