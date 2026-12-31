'use client';

import { formatCompactNumber } from '@helpers/formatting/format/format.helper';
import { useTranslations } from 'next-intl';
import type { TypicalViews } from './use-typical-views';

/** The account's own median views, before there is anything to measure. */
export default function PostSidebarTypicalViews({
  format,
  medianViews,
  sampleSize,
}: TypicalViews) {
  const translate = useTranslations('ui.postDetailInspector');

  return (
    <div className="flex flex-col gap-1 py-4">
      <dl className="text-sm">
        <div className="flex items-center justify-between gap-4">
          <dt className="font-medium">{translate('typicalViews')}</dt>
          <dd className="tabular-nums">{formatCompactNumber(medianViews)}</dd>
        </div>
      </dl>
      <p className="text-xs text-muted-foreground">
        {translate('typicalViewsBasis', { count: sampleSize, format })}
      </p>
    </div>
  );
}
