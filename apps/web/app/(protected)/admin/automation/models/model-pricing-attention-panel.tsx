'use client';

import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { ButtonVariant } from '@genfeedai/contracts';
import type {
  AdminModelPricingRow,
  ModelPricingAttentionLevel,
} from '@genfeedai/contracts/interfaces';
import type { ModelPricingAttentionPanelProps } from '@props/admin/model-fix-prompt.props';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { MetaLine } from '@ui/typography/meta-line';
import {
  CircleAlert,
  ClipboardCopy,
  TriangleAlert,
  Wrench,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { useAdminModelPricingReport } from './use-admin-model-pricing-report';
import { useFixModelPricing } from './use-fix-model-pricing';

function reasonsFor(
  row: AdminModelPricingRow,
  level: ModelPricingAttentionLevel,
): string[] {
  return row.attention
    .filter((item) => item.level === level)
    .map((item) => item.reason);
}

/**
 * Models that need an operator, red first (cannot be priced: price missing, zero
 * credits or unpriceable) then orange (a price still charges but needs review).
 */
export default function ModelPricingAttentionPanel({
  onCopyFixPrompt,
}: ModelPricingAttentionPanelProps) {
  const t = useTranslations('pages.adminModelPricing');
  const [isRedExpanded, setIsRedExpanded] = useState(false);
  const [isOrangeExpanded, setIsOrangeExpanded] = useState(false);
  const { data: report } = useAdminModelPricingReport();
  const { openConfirm } = useConfirmModal();
  const { fixAll, isFixing } = useFixModelPricing();
  const { red, orange } = useMemo(() => {
    const rows = report?.rows ?? [];
    return {
      orange: rows.filter((row) => row.attentionLevel === 'orange'),
      red: rows.filter((row) => row.attentionLevel === 'red'),
    };
  }, [report]);

  if (red.length === 0 && orange.length === 0) return null;

  const fixAllButton = (
    <Button
      className="shrink-0"
      icon={<Wrench aria-hidden="true" className="size-3.5" />}
      isDisabled={isFixing}
      onClick={() =>
        openConfirm({
          confirmLabel: t('fixAllConfirmLabel'),
          label: t('fixAllPricing'),
          message: t('fixAllConfirmMessage'),
          onConfirm: () => void fixAll(),
        })
      }
      variant={ButtonVariant.SECONDARY}
      withWrapper={false}
    >
      {isFixing ? t('fixingPricing') : t('fixAllPricing')}
    </Button>
  );

  const actionButtons = (
    <div className="flex shrink-0 gap-2">
      <Button
        className="shrink-0"
        icon={<ClipboardCopy aria-hidden="true" className="size-3.5" />}
        onClick={onCopyFixPrompt}
        variant={ButtonVariant.SECONDARY}
        withWrapper={false}
      >
        {t('copyFixPrompt')}
      </Button>
      {fixAllButton}
    </div>
  );

  return (
    <section
      className="mb-4 space-y-3"
      data-testid="model-pricing-attention"
      aria-label={t('attentionLabel')}
    >
      {red.length > 0 ? (
        <Alert
          variant="destructive"
          data-testid="model-pricing-attention-red"
          icon={<CircleAlert aria-hidden="true" className="size-4" />}
        >
          <div className="col-start-2 flex items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <AlertTitle>
                {t('attentionRedTitle', { count: red.length })}
              </AlertTitle>
              <AlertDescription>
                <p>{t('attentionRedHint')}</p>
              </AlertDescription>
            </div>
            {actionButtons}
          </div>
          <AlertDescription>
            <ul className="mt-2 list-disc space-y-1 pl-4">
              {(isRedExpanded ? red : red.slice(0, 5)).map((row) => (
                <li key={row.id}>
                  <span className="font-medium">{row.key}</span>
                  {' — '}
                  <MetaLine isInline items={reasonsFor(row, 'red')} />
                </li>
              ))}
            </ul>
            {red.length > 5 ? (
              <Button
                variant={ButtonVariant.GHOST}
                className="mt-2"
                aria-expanded={isRedExpanded}
                onClick={() => setIsRedExpanded(!isRedExpanded)}
              >
                {isRedExpanded
                  ? t('showLess')
                  : t('showMoreModels', { count: red.length - 5 })}
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
      {orange.length > 0 ? (
        <Alert
          variant="warning"
          data-testid="model-pricing-attention-orange"
          icon={<TriangleAlert aria-hidden="true" className="size-4" />}
        >
          <div className="col-start-2 flex items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <AlertTitle>
                {t('attentionOrangeTitle', { count: orange.length })}
              </AlertTitle>
              <AlertDescription>
                <p>{t('attentionOrangeHint')}</p>
              </AlertDescription>
            </div>
            {red.length === 0 ? actionButtons : null}
          </div>
          <AlertDescription>
            <ul className="mt-2 list-disc space-y-1 pl-4">
              {(isOrangeExpanded ? orange : orange.slice(0, 5)).map((row) => (
                <li key={row.id}>
                  <span className="font-medium">{row.key}</span>
                  {' — '}
                  <MetaLine isInline items={reasonsFor(row, 'orange')} />
                </li>
              ))}
            </ul>
            {orange.length > 5 ? (
              <Button
                variant={ButtonVariant.GHOST}
                className="mt-2"
                aria-expanded={isOrangeExpanded}
                onClick={() => setIsOrangeExpanded(!isOrangeExpanded)}
              >
                {isOrangeExpanded
                  ? t('showLess')
                  : t('showMoreModels', { count: orange.length - 5 })}
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
    </section>
  );
}
