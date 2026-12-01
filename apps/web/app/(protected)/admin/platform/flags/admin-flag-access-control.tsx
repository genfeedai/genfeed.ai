'use client';

import { SegmentedControl } from '@ui/primitives/segmented-control';
import { useTranslations } from 'next-intl';
import type {
  AdminFlagAccess,
  AdminFlagAccessControlProps,
} from '@/features/admin/props/admin-flags.props';
import {
  accessChoicesOf,
  accessOf,
  blockingAncestorOf,
  flagsForAccess,
} from './admin-flag-rows';

const ACCESS_ORDER: readonly AdminFlagAccess[] = ['off', 'preview', 'released'];

/**
 * One choice per row: Off, Preview or Released. A choice the flag cannot take
 * (no Preview without a release switch) stays visible but disabled, so every
 * row lines up. A flag held off by its parent cannot be changed.
 */
export default function AdminFlagAccessControl({
  flags,
  isSaving,
  onChange,
  row,
}: AdminFlagAccessControlProps) {
  const translate = useTranslations('pages.adminFlags');
  const choices = accessChoicesOf(row);
  const isBlocked =
    row.enabledKey !== undefined &&
    blockingAncestorOf(row.enabledKey, flags) !== null;

  return (
    <SegmentedControl<AdminFlagAccess>
      ariaLabel={translate(`flags.${row.flagKey}.label`)}
      isDisabled={isSaving || isBlocked}
      onValueChange={(access) => {
        void onChange(flagsForAccess(row, access));
      }}
      options={ACCESS_ORDER.map((access) => ({
        isDisabled: !choices.includes(access),
        label: translate(`access.${access}`),
        tooltip: choices.includes(access)
          ? undefined
          : translate(`access.unavailable.${access}`),
        value: access,
      }))}
      size="sm"
      value={accessOf(row, flags)}
    />
  );
}
