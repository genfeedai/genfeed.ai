import type { MarginInputMode } from '@genfeedai/contracts';
import type {
  IBrandVisionModelOptions,
  IPlatformFeatureSettings,
  IXMentionAccountOption,
  TypedDecisionMode,
  TypedDecisionProviderName,
} from '@genfeedai/contracts/interfaces';
import type { ReactNode } from 'react';

/** Pages of /admin/platform; every page's fields save on change. */
export type PlatformSettingsTab =
  | 'billing'
  | 'ai'
  | 'agent'
  | 'media'
  | 'providers'
  | 'accounts'
  | 'notifications';

/** Feature switches whose value is a nullable string, cleared to `null`. */
export type PlatformNullableTextFeatureSettingKey = {
  [TKey in keyof IPlatformFeatureSettings]: IPlatformFeatureSettings[TKey] extends
    | string
    | null
    ? null extends IPlatformFeatureSettings[TKey]
      ? TKey
      : never
    : never;
}[keyof IPlatformFeatureSettings];

/** Feature switches whose value is a plain string; an emptied field saves `''`. */
export type PlatformRequiredTextFeatureSettingKey = {
  [TKey in keyof IPlatformFeatureSettings]: IPlatformFeatureSettings[TKey] extends string
    ? string extends IPlatformFeatureSettings[TKey]
      ? TKey
      : never
    : never;
}[keyof IPlatformFeatureSettings];

/** A titled group of fields inside one platform settings page. */
export interface PlatformSettingsGroupProps {
  children: ReactNode;
  description?: string;
  title?: string;
}

/** Feature switches whose value is a number (modes, counts, thresholds). */
export type PlatformNumericFeatureSettingKey = {
  [TKey in keyof IPlatformFeatureSettings]: IPlatformFeatureSettings[TKey] extends number
    ? TKey
    : never;
}[keyof IPlatformFeatureSettings];

/** The product feature switches of one /admin/platform page (#5407). */
export interface PlatformFeatureSettingsFieldsProps {
  /** Catalog models an operator can pick for brand OCR and brand detection. */
  brandVisionModels: IBrandVisionModelOptions;
  /** The deployment has an email provider; email verification needs one. */
  isEmailDeliveryConfigured: boolean;
  isDisabled?: boolean;
  onChange: (next: IPlatformFeatureSettings) => void;
  /** Reports each numeric field's validity so the page holds a save back. */
  onValidityChange: (fieldId: string, isValid: boolean) => void;
  section: PlatformSettingsTab;
  settings: IPlatformFeatureSettings;
  /** Connected X accounts an operator can pick to receive mentions. */
  xMentionAccounts: readonly IXMentionAccountOption[];
}

/**
 * A numeric switch. The field keeps the operator's text while it is invalid
 * and only commits a value inside `min..max`; `isOptional` lets an empty field
 * commit `null` (for example, "keep the default threshold").
 */
export interface PlatformNumberSettingFieldProps {
  helpText?: string;
  id: string;
  isDisabled?: boolean;
  isInteger?: boolean;
  isOptional?: boolean;
  label: string;
  max: number;
  min: number;
  onCommit: (value: number | null) => void;
  onValidityChange: (fieldId: string, isValid: boolean) => void;
  placeholder?: string;
  value: number | null;
}

export interface PlatformModeSettingFieldProps<
  TMode extends TypedDecisionMode,
> {
  helpText?: string;
  id: string;
  isDisabled?: boolean;
  label: string;
  modes: readonly TMode[];
  onChange: (mode: TMode) => void;
  value: TMode;
}

/** The margin multipliers an operator edits as percentages on /admin/platform/billing. */
interface PlatformMarginFieldsState {
  /** Why the typed percentage cannot be saved yet. */
  agentChatError?: string;
  agentChatPercentInput: string;
  agentChatReadout: string;
  /** Why the typed percentage cannot be saved yet. */
  generationError?: string;
  generationPercentInput: string;
  generationReadout: string;
  marginInputMode: MarginInputMode;
  /** `margin` or `markup`, for the field labels. */
  modeUnit: 'margin' | 'markup';
  onAgentChatPercentInputChange: (value: string) => void;
  onGenerationPercentInputChange: (value: string) => void;
  onModeChange: (mode: string) => void;
}

/**
 * The platform settings every /admin/platform page edits. The settings layout
 * owns the one copy and writes it a moment after each edit.
 */
export interface PlatformSettingsContextValue {
  brandVisionModels: IBrandVisionModelOptions;
  featureSettings: IPlatformFeatureSettings;
  isEmailDeliveryConfigured: boolean;
  isLoading: boolean;
  isRefreshing: boolean;
  margins: PlatformMarginFieldsState;
  onFeatureFieldValidityChange: (fieldId: string, isValid: boolean) => void;
  onFeatureSettingsChange: (next: IPlatformFeatureSettings) => void;
  onTypedDecisionProviderChange: (provider: TypedDecisionProviderName) => void;
  refresh: () => Promise<void>;
  typedDecisionProvider: TypedDecisionProviderName;
  xMentionAccounts: readonly IXMentionAccountOption[];
}

/** Translated validation messages for an operator-entered percent. */
export interface MarginInputErrors {
  marginTooHigh: string;
  markupTooLow: string;
  notANumber: string;
}
