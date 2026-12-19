'use client';

import { CardGap, CardPadding } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import {
  AudioLines,
  Clapperboard,
  FileText,
  Image as ImageIcon,
  type LucideIcon,
  Scissors,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { SignedOutSampleProps } from './props/signed-out-start.props';

const LIBRARY_SAMPLES = [
  { icon: Clapperboard, labelKey: 'librarySamples.reel' },
  { icon: ImageIcon, labelKey: 'librarySamples.portrait' },
  { icon: Scissors, labelKey: 'librarySamples.clip' },
  { icon: ImageIcon, labelKey: 'librarySamples.cover' },
  { icon: AudioLines, labelKey: 'librarySamples.voice' },
  { icon: FileText, labelKey: 'librarySamples.post' },
] as const satisfies readonly { icon: LucideIcon; labelKey: string }[];

const CALENDAR_SAMPLES = [
  { dayKey: 'days.mon', entryKey: 'librarySamples.reel' },
  { dayKey: 'days.tue', entryKey: null },
  { dayKey: 'days.wed', entryKey: 'librarySamples.post' },
  { dayKey: 'days.thu', entryKey: null },
  { dayKey: 'days.fri', entryKey: 'librarySamples.clip' },
] as const;

/** Shapes only: a number here could read as a promised result. */
const ANALYTICS_SAMPLES = [
  { barClassName: 'w-11/12', labelKey: 'librarySamples.reel' },
  { barClassName: 'w-1/2', labelKey: 'librarySamples.clip' },
  { barClassName: 'w-1/3', labelKey: 'librarySamples.portrait' },
  { barClassName: 'w-1/5', labelKey: 'librarySamples.post' },
] as const;

export default function SignedOutSample({ section }: SignedOutSampleProps) {
  const t = useTranslations('common.signedOutStart');

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 px-4 py-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">{t(section)}</h1>
        <p className="text-sm text-muted-foreground">
          {t(section === 'threads' ? 'threadsEmpty' : 'sample')}
        </p>
      </header>
      {section === 'library' ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {LIBRARY_SAMPLES.map(({ icon: Icon, labelKey }) => (
            <li key={labelKey} className="flex flex-col gap-2 text-sm">
              <Card
                bodyClassName="aspect-square items-center justify-center"
                padding={CardPadding.NONE}
              >
                <Icon
                  aria-hidden="true"
                  className="size-8 text-muted-foreground"
                />
              </Card>
              {t(labelKey)}
            </li>
          ))}
        </ul>
      ) : null}
      {section === 'calendar' ? (
        <ul className="grid gap-2 sm:grid-cols-5">
          {CALENDAR_SAMPLES.map(({ dayKey, entryKey }) => (
            <Card
              key={dayKey}
              as="li"
              bodyClassName="flex-row items-center justify-between sm:min-h-32 sm:flex-col sm:items-start sm:justify-start"
              gap={CardGap.SM}
              padding={CardPadding.SM}
            >
              <span className="text-sm font-medium">{t(dayKey)}</span>
              {entryKey ? (
                <span className="rounded-md bg-tertiary px-2 py-1 text-sm">
                  {t(entryKey)}
                </span>
              ) : (
                <span className="text-sm text-muted-foreground">
                  {t('free')}
                </span>
              )}
            </Card>
          ))}
        </ul>
      ) : null}
      {section === 'analytics' ? (
        <Card as="section" gap={CardGap.LG}>
          <h2 className="text-sm font-medium">{t('analyticsTitle')}</h2>
          <ul className="flex flex-col gap-3 text-sm">
            {ANALYTICS_SAMPLES.map(({ barClassName, labelKey }) => (
              <li key={labelKey} className="flex items-center gap-3">
                <span className="w-32 shrink-0">{t(labelKey)}</span>
                <span aria-hidden="true" className="flex-1">
                  <span
                    className={`block h-3 rounded-full bg-foreground/40 ${barClassName}`}
                  />
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
