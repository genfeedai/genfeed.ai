import { formatPlatformLabel } from '@genfeedai/contracts';
import {
  isRecord,
  readNonBlankStringOrNull as readString,
} from '@genfeedai/utils/data/extract.util';

const LEADING_AT = /^@+/;

/** A channel account as the inbox names it. */
export interface ReleaseAccount {
  brandId: string | null;
  externalHandle: string | null;
  externalName: string | null;
}

function releaseTargets(release: unknown): Record<string, unknown>[] {
  return isRecord(release) && Array.isArray(release.targets)
    ? release.targets.filter(isRecord)
    : [];
}

export function releaseCredentialIds(release: unknown): string[] {
  return releaseTargets(release).flatMap(
    (target) => readString(target.credentialId) ?? [],
  );
}

/** The time a post goes out, in the timezone it was planned in and named. */
function publishTime(
  scheduledDate: string | null,
  timezone: string | null,
): string | null {
  if (!scheduledDate) return null;
  const date = new Date(scheduledDate);
  if (Number.isNaN(date.getTime())) return null;
  const format = (timeZone: string) =>
    `${date.toLocaleString('en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone,
    })} (${timeZone})`;
  try {
    return format(timezone ?? 'UTC');
  } catch {
    // An unknown timezone name still gets a time the reviewer can read.
    return format('UTC');
  }
}

/**
 * What a reviewer needs to decide on one scheduled post: where and when it
 * goes out, how much media and whether it repeats, and the text of every
 * channel. Channels with a text of their own are each named above it.
 */
export function describeScheduledRelease(
  release: Record<string, unknown>,
  accounts: ReadonlyMap<string, ReleaseAccount>,
): { details: string | null; text: string | null } {
  const baseText = readString(release.baseContent);
  const channels = releaseTargets(release).map((target) => {
    const account = accounts.get(readString(target.credentialId) ?? '');
    const handle = account?.externalHandle?.replace(LEADING_AT, '');
    return {
      label: [
        formatPlatformLabel(target.platform),
        handle ? `@${handle}` : account?.externalName,
      ]
        .filter(Boolean)
        .join(' '),
      text: readString(target.caption) ?? baseText,
      time: publishTime(
        readString(target.scheduledDate) ?? readString(release.scheduledDate),
        readString(target.timezone) ?? readString(release.timezone),
      ),
    };
  });
  const mediaCount = Array.isArray(release.media) ? release.media.length : 0;
  const frequency = isRecord(release.recurrence)
    ? readString(release.recurrence.frequency)
    : null;
  const details = [
    ...channels.map(({ label, time }) =>
      [label, time].filter(Boolean).join(', '),
    ),
    mediaCount > 0
      ? `${mediaCount} media ${mediaCount === 1 ? 'file' : 'files'}`
      : null,
    frequency && frequency !== 'never' ? `Repeats ${frequency}` : null,
  ].filter(Boolean);
  const isSameText = channels.every(
    ({ text }) => text === (channels[0]?.text ?? null),
  );
  return {
    details: details.join(' · ') || null,
    text: isSameText
      ? (channels[0]?.text ?? baseText)
      : channels
          .map(({ label, text }) => `${label}:\n${text ?? ''}`)
          .join('\n\n'),
  };
}
