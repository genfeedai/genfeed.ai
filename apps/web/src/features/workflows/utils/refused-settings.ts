import { humanizeIdentifier } from '@/features/workflows/utils/execution-steps';

/** Written by our own input check, never by a provider. */
const INPUT_REFUSAL_PATTERN =
  /Action contract input validation failed \[action=[^\]]*\] (.+)$/s;
const ISSUE_PATTERN = /^\$\.([\w$]+)\S*: (.+)$/s;
const UNKNOWN_SETTING = 'must NOT have additional properties';
const MISSING_SETTING = 'must have required property';

export type SettingRefusalKey =
  | 'settingMissing'
  | 'settingNotAccepted'
  | 'settingUnknown';

export interface SettingRefusal {
  key: SettingRefusalKey;
  setting: string;
}

function refusalKey(message: string): SettingRefusalKey {
  if (message.startsWith(UNKNOWN_SETTING)) return 'settingUnknown';
  return message.startsWith(MISSING_SETTING)
    ? 'settingMissing'
    : 'settingNotAccepted';
}

/** The settings a step refused to start with, once each, in plain names. */
export function getRefusedSettings(
  error: string | null | undefined,
): SettingRefusal[] {
  const details = INPUT_REFUSAL_PATTERN.exec(error ?? '')?.[1];
  const refusals = new Map<string, SettingRefusal>();
  for (const issue of details?.split('; ') ?? []) {
    const [, name, message] = ISSUE_PATTERN.exec(issue) ?? [];
    const setting = name && humanizeIdentifier(name);
    if (!setting || !message || refusals.has(setting)) continue;
    refusals.set(setting, { key: refusalKey(message), setting });
  }
  return [...refusals.values()];
}
