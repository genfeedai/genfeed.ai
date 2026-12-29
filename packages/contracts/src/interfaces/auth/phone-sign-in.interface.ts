/** A one-time code the signed-in computer shows as a QR code. */
export interface IPhoneSignInStart {
  expiresAt: string;
  /** Names the request on later calls. It cannot sign anyone in. */
  requestId: string;
  /** What the QR code holds. Never log, store or send it anywhere else. */
  url: string;
}

/** What the computer that shows the code knows about it. */
export interface IPhoneSignInStatus {
  /** The number on the phone is one of these. Set once a phone scanned. */
  choices?: number[];
  deviceName?: string;
  expiresAt: string;
  status: 'approved' | 'scanned' | 'signedIn' | 'waiting';
}

/** The phone that scanned the code first. */
export interface IPhoneSignInClaim {
  /** The person picks this number on the computer. */
  number: number;
  /** Known to this phone only; it collects the session with it. */
  phoneSecret: string;
  requestId: string;
}
