import { Switch } from '@ui/primitives/switch';
import SettingsRow from '@ui/settings/SettingsRow';
import type { ReactNode } from 'react';

export interface SettingsToggleRowProps {
  /** Marks the switch as one the agent never flips: a sentence on what it does. */
  agentConfirm?: string;
  /** Optional status pill placed next to the label (e.g. a Mixed badge). */
  badge?: ReactNode;
  description?: ReactNode;
  error?: ReactNode;
  isChecked: boolean;
  isDisabled?: boolean;
  label: string;
  onCheckedChange: (isChecked: boolean) => void;
}

/** One on/off setting: its name on the left, its switch on the right. */
export default function SettingsToggleRow({
  agentConfirm,
  badge,
  description,
  error,
  isChecked,
  isDisabled,
  label,
  onCheckedChange,
}: SettingsToggleRowProps) {
  return (
    <SettingsRow
      badge={badge}
      description={description}
      error={error}
      isInline
      label={label}
    >
      <Switch
        aria-label={label}
        data-agent-confirm={agentConfirm}
        isChecked={isChecked}
        isDisabled={isDisabled}
        onCheckedChange={onCheckedChange}
      />
    </SettingsRow>
  );
}
