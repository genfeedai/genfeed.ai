/** What the page says about one control, read in an isolated world. */
export interface BrowserElementFacts {
  /** Text waiting in the same form, dialog or post composer. */
  draft: string;
  /** Changes whenever the control, its draft or the page does. */
  fingerprint: string;
  hasPopup: boolean;
  /** Absolute link target; empty for anything but a link. */
  href: string;
  isDownload: boolean;
  isEditable: boolean;
  isPassword: boolean;
  isSamePageLink: boolean;
  isSubmit: boolean;
  isToggle: boolean;
  name: string;
  role: string;
  tag: string;
  testId: string;
}

export interface BrowserPageContent {
  elements: string[];
  text: string;
}

export interface BrowserApprovalRequest {
  /** The draft that would be sent, or null. */
  detail: string | null;
  /** Fires when nobody waits for the answer any more. */
  signal: AbortSignal;
  threadId: string;
  title: string;
  turnId: string;
}

export type BrowserApproval = (
  request: BrowserApprovalRequest,
) => Promise<boolean>;

export interface ImportedCookie {
  /** Undefined for a host-only cookie; Electron widens any domain it gets. */
  domain: string | undefined;
  expirationDate: number | undefined;
  httpOnly: boolean;
  name: string;
  path: string;
  sameSite: 'lax' | 'no_restriction' | 'strict' | 'unspecified';
  secure: boolean;
  url: string;
  value: string;
}

export interface CookieReadResult {
  cookies: ImportedCookie[];
  /** Cookies of the social sites that could not be read. */
  unreadableCount: number;
}
