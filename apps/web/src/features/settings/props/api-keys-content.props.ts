import type {
  ApiKeyPermissionLevel,
  ApiKeyPermissionLevels,
} from '@genfeedai/contracts/interfaces';
import type { ApiKey } from '@genfeedai/models/auth/api-key.model';

export type ProductApiKeyForm = {
  allowedIps: string;
  /** Empty for every brand; otherwise the one brand the key is limited to. */
  brandId: string;
  description: string;
  expiresAt: string;
  label: string;
  permissionLevels: ApiKeyPermissionLevels;
  rateLimit: string;
};

/** A key shown once, right after it is created or rotated. */
export type ProductPlainKey = {
  key: string;
  label: string;
  title: string;
};

/** Why a key is worth cleaning up. */
export type ApiKeyStaleReason =
  | { kind: 'expired'; expiresAt: string }
  | { kind: 'neverUsed'; days: number }
  | { kind: 'idle'; days: number };

export type AuthorizedApiKeysContentProps = {
  organizationId: string;
  isKeylessSelfHosted: boolean;
};

export type ApiKeyPermissionEditorProps = {
  /** Show only these permission groups; omit for all of them. */
  groupIds?: readonly string[];
  isDisabled?: boolean;
  levels: ApiKeyPermissionLevels;
  onLevelChange: (resourceId: string, level: ApiKeyPermissionLevel) => void;
};

export type ApiKeyRevealDialogProps = {
  label: string;
  onClose: () => void;
  secret: string;
  title: string;
};

export type ApiKeyCreateDialogProps = {
  brands: readonly { id: string; label: string }[];
  isCreating: boolean;
  onClose: () => void;
  onCreate: (form: ProductApiKeyForm) => Promise<void>;
};

export type ApiKeyRotateDialogProps = {
  apiKey: ApiKey;
  isRotating: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

export type ApiKeyRevokeDialogProps = {
  apiKey: ApiKey;
  isRevoking: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

export type ApiKeyCleanupDialogProps = {
  apiKeys: readonly ApiKey[];
  isRevoking: boolean;
  onClose: () => void;
  onRevoke: (ids: string[]) => void;
};

export type ApiKeyPanelProps = {
  apiKey: ApiKey;
  brands: readonly { id: string; label: string }[];
  isMutating: boolean;
  onLevelChange: (
    apiKey: ApiKey,
    resourceId: string,
    level: ApiKeyPermissionLevel,
  ) => void;
  onRevoke: (apiKey: ApiKey) => void;
  onRotate: (apiKey: ApiKey) => void;
  /** The levels a permission save is writing; the editor waits while set. */
  pendingLevels?: Readonly<Record<string, ApiKeyPermissionLevel>>;
};
