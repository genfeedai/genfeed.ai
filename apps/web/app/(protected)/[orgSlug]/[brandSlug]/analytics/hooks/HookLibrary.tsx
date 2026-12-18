'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { ButtonSize, ButtonVariant, ModalEnum } from '@genfeedai/contracts';
import { buildHookLibrary } from '@helpers/analytics/hook-library.helper';
import { formatCompactNumber } from '@helpers/formatting/format/format.helper';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LazyModalPost } from '@/components/lazy/modal/LazyModal';
import type { HookLibraryProps } from '@/features/analytics/props/hook-analysis-section.props';

type Lever = ReturnType<typeof buildHookLibrary>[number]['lever'];

export default function HookLibrary({ hooks, videos }: HookLibraryProps) {
  const t = useTranslations('pages.analytics.hookLibrary');
  const { credentials } = useBrand();
  const [selected, setSelected] = useState<Lever | 'all'>('all');
  const [draft, setDraft] = useState<{ text: string; version: number } | null>(
    null,
  );
  const rows = buildHookLibrary(hooks, videos);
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
