/** Social sites whose logins the Desktop browser may import. */
export type DesktopBrowserSiteKey =
  | 'facebook'
  | 'instagram'
  | 'linkedin'
  | 'pinterest'
  | 'reddit'
  | 'threads'
  | 'tiktok'
  | 'x'
  | 'youtube';

export type DesktopBrowserImportSourceId =
  | 'arc'
  | 'brave'
  | 'chrome'
  | 'chromium'
  | 'edge'
  | 'firefox'
  | 'helium'
  | 'opera'
  | 'safari'
  | 'vivaldi'
  | 'zen';

export interface IDesktopBrowserImportProfile {
  /** Folder of the profile, relative to the browser's own data folder. */
  directory: string;
  name: string;
}

export interface IDesktopBrowserImportSource {
  id: DesktopBrowserImportSourceId;
  name: string;
  profiles: IDesktopBrowserImportProfile[];
}

export interface IDesktopBrowserImportRequest {
  profileDirectory: string;
  sourceId: DesktopBrowserImportSourceId;
}

export type DesktopBrowserImportFailure =
  | 'keychain-denied'
  | 'needs-full-disk-access'
  | 'read-failed'
  | 'unknown-profile';

/** Counts only. Cookie values never leave the Electron main process. */
export type DesktopBrowserImportResult =
  | {
      importedCount: number;
      signedInSites: DesktopBrowserSiteKey[];
      skippedCount: number;
      status: 'imported';
    }
  | { reason: DesktopBrowserImportFailure; status: 'failed' };

/** Where the page is drawn, in CSS pixels of the app window. */
export interface IDesktopBrowserBounds {
  height: number;
  width: number;
  x: number;
  y: number;
}

export interface IDesktopBrowserState {
  /** The conversation whose agent is using the browser, or null. */
  agentThreadId: string | null;
  canGoBack: boolean;
  canGoForward: boolean;
  isLoading: boolean;
  signedInSites: DesktopBrowserSiteKey[];
  title: string;
  /** Empty before the first page. */
  url: string;
}

export interface IDesktopBrowserBridge {
  /** Signs the Desktop browser out of every site. Asks natively first. */
  clearLogins: () => Promise<boolean>;
  getState: () => Promise<IDesktopBrowserState>;
  goBack: () => Promise<void>;
  goForward: () => Promise<void>;
  importLogins: (
    request: IDesktopBrowserImportRequest,
  ) => Promise<DesktopBrowserImportResult>;
  listImportSources: () => Promise<IDesktopBrowserImportSource[]>;
  /** A bare host gets `https://`. Rejects an address that may not be opened. */
  navigate: (address: string) => Promise<void>;
  onStateChanged: (
    callback: (state: IDesktopBrowserState) => void,
  ) => () => void;
  reload: () => Promise<void>;
  /** Draws the page at these bounds; null takes it off the window. */
  setBounds: (bounds: IDesktopBrowserBounds | null) => Promise<void>;
}
