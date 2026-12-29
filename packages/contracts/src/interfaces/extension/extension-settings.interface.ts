import type { NativeHostProviderIdValue } from '../../constants/native-host.constant';
import type { ThemePreference } from '../../constants/theme.constant';
/** Which outlier badges the extension shows: every score, 3x and up, or 10x and up. */
export type ExtensionOutlierMinTier = 'all' | 'outlier' | 'breakout';

export interface PersistedExtensionSettings {
  /** Shows a creator-relative outlier badge on the posts of supported sites (#11888). */
  showOutlierScores: boolean;
  outlierMinTier: ExtensionOutlierMinTier;
  autoFill: boolean;
  autoPost: boolean;
  /** Provider the user chose to run text actions after a confirmed cloud failure; null keeps cloud only. */
  localFallbackProviderId: NativeHostProviderIdValue | null;
  theme: ThemePreference;
  recordOwnPublications: boolean;
}
export interface SettingsState extends PersistedExtensionSettings {
  isLoaded: boolean;
  settingsRevision: number;
  themeRevision: number;
}
export interface SettingsActions {
  applyStoredSettings: (settings: unknown) => void;
  applyAccountTheme: (theme: ThemePreference) => void;
  setAutoFill: (autoFill: boolean) => void;
  setAutoPost: (autoPost: boolean) => void;
  setLocalFallbackProvider: (
    providerId: NativeHostProviderIdValue | null,
  ) => void;
  setRecordOwnPublications: (enabled: boolean) => void;
  setShowOutlierScores: (enabled: boolean) => void;
  setOutlierMinTier: (tier: ExtensionOutlierMinTier) => void;
  setTheme: (theme: ThemePreference) => void;
  loadSettings: () => Promise<void>;
}
