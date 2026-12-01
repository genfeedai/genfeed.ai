'use client';

import { PLATFORM_FLAG_PARENTS } from '@genfeedai/contracts/constants';
import { useTranslations } from 'next-intl';
import type { AdminFlagNameProps } from '@/features/admin/props/admin-flags.props';
import { blockingAncestorOf } from './admin-flag-rows';

/** Indent step per nesting level, in px. */
const INDENT_PX = 24;

/**
 * The name cell of a flag row: its label, what it gates, and which parent it
 * needs or is held off by. Nested flags are indented, never boxed.
 */
export default function AdminFlagName({
  effectiveFlags,
  flags,
  row,
}: AdminFlagNameProps) {
  const translate = useTranslations('pages.adminFlags');
  const { enabledKey, flagKey } = row;
  const parent = PLATFORM_FLAG_PARENTS[flagKey];
  const blocking = enabledKey ? blockingAncestorOf(enabledKey, flags) : null;
  const notes: string[] = [];

  if (blocking !== null && enabledKey && !effectiveFlags[enabledKey]) {
    notes.push(
      translate('inactiveUnderParent', {
        parent: translate(`flags.${blocking}.label`),
      }),
    );
  } else if (parent !== undefined) {
    notes.push(
      translate('needsParent', { parent: translate(`flags.${parent}.label`) }),
    );
  }

  return (
    <div
      className="flex flex-col"
      style={{ paddingLeft: row.depth * INDENT_PX }}
    >
      <span className="font-medium text-foreground">
        {translate(`flags.${flagKey}.label`)}
      </span>
      <span className="text-xs text-muted-foreground">
        {[translate(`flags.${flagKey}.description`), ...notes].join(' ')}
      </span>
    </div>
  );
}
