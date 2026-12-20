import type { CredentialPlatform } from '../..';

/** One chat account the signed-in person connected to Genfeed */
export interface IBotAccountLink {
  id: string;
  platform: CredentialPlatform;
  /** The name the chat app showed when the person confirmed */
  remoteLabel: string | null;
  organizationLabel: string;
  verifiedAt: string;
}

/** An account the person already signed in to here and may connect as theirs */
export interface IBotAccountLinkCandidate {
  id: string;
  platform: CredentialPlatform;
  remoteLabel: string | null;
  /** The workspace connecting it would let it act in */
  organizationLabel: string;
}

export interface IBotAccountLinkOverview {
  connectableAccounts: IBotAccountLinkCandidate[];
  links: IBotAccountLink[];
  /** Chat apps a person can connect by scanning a code from settings */
  startablePlatforms: CredentialPlatform[];
}

/** A one-time link a person opens in the chat app, or scans as a QR code */
export interface IBotAccountLinkStart {
  code: string;
  url: string;
  expiresAt: string;
}

/** What a one-time code is waiting for, as its signed-in reader sees it */
export interface IBotAccountLinkChallenge {
  platform: CredentialPlatform;
  /** The chat account that answered the code; null until one does */
  sender: { label: string } | null;
  /** The workspace a confirmation connects */
  organizationLabel: string;
  expiresAt: string;
}
