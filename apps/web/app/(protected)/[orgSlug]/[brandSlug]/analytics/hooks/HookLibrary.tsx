'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { ButtonSize, ButtonVariant, ModalEnum } from '@genfeedai/contracts';
import type {
  IViralHookEffectiveness,
  IViralHookVideo,
} from '@genfeedai/contracts/interfaces';
import { formatCompactNumber } from '@helpers/formatting/format/format.helper';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LazyModalPost } from '@/components/lazy/modal/LazyModal';

const PATTERNS = [
  [
    'avoidance',
    /\b(mistakes?|avoid|stop|never|erreurs?|évitez|fehler|errores?|evita)\b/i,
  ],
  [
    'practical',
    /\b(how to|here.s how|step by step|comment|anleitung|so geht|cómo)\b/i,
  ],
  [
    'curiosity',
    /[?？]|\b(secret|why|nobody|geheimnis|warum|secreto|pourquoi)\b/i,
  ],
  ['urgency', /\b(today|before|last chance|maintenant|heute|hoy|ahora)\b/i],
  ['specificity', /\d/],
] as const;

type Lever = (typeof PATTERNS)[number][0] | 'other';

function leverFor(text: string): Lever {
  return PATTERNS.find(([, pattern]) => pattern.test(text))?.[0] ?? 'other';
}

interface LibraryProps {
  hooks: IViralHookEffectiveness[];
  videos: IViralHookVideo[];
}

export default function HookLibrary({ hooks, videos }: LibraryProps) {
  const t = useTranslations('pages.analytics.hookLibrary');
  const { credentials } = useBrand();
  const [selected, setSelected] = useState<Lever | 'all'>('all');
  const [draft, setDraft] = useState<{ text: string; version: number } | null>(
    null,
  );
  const originals = new Map(
    videos.map(({ hook }) => [hook.trim().toLowerCase(), hook.trim()]),
  );
  const rows = hooks
    .filter(({ hook }) => hook.trim())
    .map((item) => ({
      ...item,
      lever: leverFor(item.hook),
      text: originals.get(item.hook.trim().toLowerCase()) ?? item.hook,
    }));
  if (!rows.length) return null;
  const levers = [...new Set(rows.map((row) => row.lever))];
  const active =
    selected === 'all' || !levers.includes(selected) ? 'all' : selected;
  const options: Array<Lever | 'all'> = ['all', ...levers];
  return (
    <section aria-label={t('title')} className="space-y-4">
      <Heading as="h3" size="md">
        {t('title')}
      </Heading>
      <FilterMenu
        facets={[
          {
            key: 'lever',
            label: t('title'),
            defaultValue: 'all',
            value: active,
            selection: 'single',
            options: options.map((lever) => ({
              label: t(lever),
              value: lever,
            })),
            onChange: (value) =>
              setSelected(options.find((lever) => lever === value) ?? 'all'),
          },
        ]}
        onClear={() => setSelected('all')}
      />
      <ul className="max-h-96 divide-y divide-border overflow-y-auto">
        {rows
          .filter((row) => active === 'all' || active === row.lever)
          .map((row) => (
            <li
              key={row.hook}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <Badge>{t(row.lever)}</Badge>
                <Text as="p" className="break-words">
                  {row.text}
                </Text>
                <Text as="p" size="sm" color="muted">
                  {t('metrics', {
                    views: formatCompactNumber(row.avgViews),
                    count: row.postCount,
                  })}
                </Text>
              </div>
              <Button
                variant={ButtonVariant.SECONDARY}
                size={ButtonSize.SM}
                onClick={() =>
                  setDraft((previous) => ({
                    text: row.text,
                    version: (previous?.version ?? 0) + 1,
                  }))
                }
              >
                {t('use')}
              </Button>
            </li>
          ))}
      </ul>
      {draft && (
        <LazyModalPost
          key={draft.version}
          credentials={credentials}
          modalId={ModalEnum.POST_COMPOSE}
          initialDescription={draft.text}
        />
      )}
    </section>
  );
}
