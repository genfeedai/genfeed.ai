import type { CredentialPlatform } from '@genfeedai/contracts';
import type {
  AccountHealthSummary,
  AccountPublishingContext,
} from '@genfeedai/contracts/interfaces';
import type { IconComponent } from '@genfeedai/contracts/types/icon';
import type { BrandDetailSocialConnection } from '@genfeedai/props/pages/brand-detail.props';

/** `adsOnly`: a Facebook login that shared no Page, usable for Meta Ads only. */
export type AccountConnectionStatus =
  | 'adsOnly'
  | 'connected'
  | 'needsReconnect';

export interface AccountCellProps {
  connection: BrandDetailSocialConnection;
}

export interface AccountStatusBadgeProps {
  connection: BrandDetailSocialConnection;
  /**
   * Live health, fetched separately from the brand payload (see
   * `CredentialsService.listBrandAccountHealth`). Falls back to
   * `connection.accountHealth` when omitted; needs-reconnect still wins
   * over either source.
   */
  health?: AccountHealthSummary;
}

/** Whether each connected account can publish, by credential. */
export interface AccountsReadiness {
  contexts: Readonly<Record<string, AccountPublishingContext>>;
  /** Connected accounts whose readiness could not be read. */
  failedCredentialIds: readonly string[];
}

type ReadinessCheckName =
  | 'appReview'
  | 'callback'
  | 'permissions'
  | 'quota'
  | 'token';

/** An account's status in its row: a message key and how it reads. */
export interface AccountRowStatus {
  label:
    | 'adsOnly'
    | 'dmReconnectBadge'
    | `readiness.status.${
        | ReadinessCheckName
        | 'blocked'
        | 'checking'
        | 'ready'
        | 'reconnect'
        | 'setup'
        | 'unavailable'}`;
  /** `attention` sorts first and counts as needing attention. */
  tone: 'attention' | 'neutral' | 'ready';
}

export interface AccountRowStatusInput {
  connection: BrandDetailSocialConnection;
  hasReadinessFailed: boolean;
  readiness?: AccountPublishingContext['readiness'];
}

/** One account in the Accounts table. */
export interface AccountRow {
  connection: BrandDetailSocialConnection;
  context: AccountPublishingContext | undefined;
  hasReadinessFailed: boolean;
  status: AccountRowStatus;
}

export interface AccountRowDetailProps extends Omit<AccountRow, 'status'> {
  isReconnectDisabled: boolean;
  isReconnecting: boolean;
  onGoLive: (connection: BrandDetailSocialConnection) => void;
  onOpenSettings: (connection: BrandDetailSocialConnection) => void;
  onReconnect: (connection: BrandDetailSocialConnection) => void;
}

export type AccountSettingsSection = 'health' | 'import' | 'postingTimes';

export interface AccountSettingsSectionsProps {
  brandId: string;
  connection: BrandDetailSocialConnection;
  health?: AccountHealthSummary;
  onReconnect: (connection: BrandDetailSocialConnection) => void;
}

export interface AccountSettingsPageProps extends AccountSettingsSectionsProps {
  /** Disconnect was asked for; the page shows the confirmation in place. */
  isConfirmingDisconnect: boolean;
  isDisconnecting: boolean;
  isReconnectDisabled: boolean;
  onCancelDisconnect: () => void;
  onConfirmDisconnect: () => void;
  /** Omitted for roles that may not disconnect, which hides the button. */
  onRequestDisconnect?: () => void;
}

export interface AccountHistoryImportPanelProps {
  brandId: string;
  connection: BrandDetailSocialConnection;
}

export interface AccountsTableProps {
  /** Live health fetched for the brand, keyed by `credentialId` in each entry. */
  accountHealth: AccountHealthSummary[];
  connections: BrandDetailSocialConnection[];
  onConnectAccount: () => void;
  onGoLive: (connection: BrandDetailSocialConnection) => void;
  onOpenSettings: (connection: BrandDetailSocialConnection) => void;
  onReconnect: (connection: BrandDetailSocialConnection) => void;
  readiness: AccountsReadiness;
  /** Which specific credential's Reconnect flow is in flight — disables only that row, not every account on the same platform. */
  reconnectingCredentialId: string | null;
  /** Platforms whose OAuth connect route is not currently available (e.g. Threads readiness). */
  unavailablePlatforms: ReadonlySet<CredentialPlatform>;
}

/**
 * Readiness of a connect tile's OAuth route. Deliberately re-declared here
 * (rather than imported from `@genfeedai/helpers/oauth/oauth-connect-platforms`) —
 * `packages/ui` already depends on `packages/props` for component prop
 * types, so importing a `packages/ui` module back into a `packages/props`
 * file would form a package-level cycle even though this one import is
 * type-only and no single file cycle exists. The three literals are
 * structurally identical to `OAuthConnectReadiness`, so a real catalog
 * entry is assignable here without a cast.
 */
export type ConnectPlatformReadiness = 'available' | 'unavailable' | 'unknown';

/**
 * Structural counterpart of `ResolvedOAuthConnectPlatform` — see
 * `ConnectPlatformReadiness` for why this isn't imported directly.
 *
 * `category` is widened from `OAuthConnectPlatformCategoryId` to `string`
 * for the same reason: that type lives in `@genfeedai/helpers/oauth/oauth-connect-platforms`,
 * and importing it here would form the same `packages/props` -> `packages/ui`
 * cycle. The real catalog only ever produces its known category ids, so a
 * mistyped literal at a call site still fails structurally against
 * `ResolvedOAuthConnectPlatform` — just not as a type error at *this*
 * boundary. Moving the category-id union into `packages/contracts` would
 * close that gap but wasn't done here to avoid touching an unclaimed
 * package during this change.
 */
export interface ConnectAccountPlatform {
  category: string;
  connectMethod?: 'oauth' | 'api_key' | 'add_bot_link';
  connectId?: string;
  Icon: IconComponent;
  iconClassName: string;
  isConnectAvailable: boolean;
  label: string;
  platform: CredentialPlatform;
  readiness: ConnectPlatformReadiness;
  servicePath?: string;
}

/**
 * Structural counterpart of `OAuthConnectPlatformGroup<ResolvedOAuthConnectPlatform>`.
 * `id` has the same `string`-widening trade-off as `category` above.
 */
export interface ConnectAccountPlatformGroup {
  description: string;
  id: string;
  label: string;
  platforms: ConnectAccountPlatform[];
}

export interface ConnectAccountModalProps {
  connectingPlatform: string | null;
  /**
   * Render the list in place, as a page inside a modal, instead of a dialog.
   * `open` and `onOpenChange` are then the caller's to honour.
   */
  inline?: boolean;
  onConnect: (item: ConnectAccountPlatform) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  /** Live connected accounts per platform: the count and avatars on each tile. */
  platformConnections: Partial<
    Record<CredentialPlatform, BrandDetailSocialConnection[]>
  >;
  platformGroups: ConnectAccountPlatformGroup[];
}

/** The connect tile a key form opens for (Ghost, dev.to or Beehiiv). */
export interface ApiKeyConnectTarget {
  platform: CredentialPlatform;
  /**
   * The stored account being reconnected: Ghost's site URL or Beehiiv's
   * publication id, filled in so the reconnect updates that account.
   */
  reconnectExternalId?: string | null;
  /** `/v1/services/{servicePath}/connect`; also names the form's messages. */
  servicePath: string;
}

/** Which inputs a key form shows beyond the API key itself. */
export interface ApiKeyConnectFormFields {
  /** Beehiiv: an optional publication id; the first publication otherwise. */
  hasPublicationId: boolean;
  /** Ghost: the site URL the key belongs to. */
  hasSiteUrl: boolean;
}

export interface ApiKeyConnectDialogProps {
  brandId: string;
  /** A page in place (inside the Settings modal) instead of a dialog. */
  inline?: boolean;
  /** Runs after the credential is stored, to reload the brand's accounts. */
  onConnected: () => void | Promise<void>;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  /** Kept after close so the form does not change while it animates out. */
  target: ApiKeyConnectTarget | null;
}

export interface FacebookLiveDialogProps {
  /** Kept after close so the dialog does not change while it animates out. */
  connection: BrandDetailSocialConnection | null;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}
