'use client';

import { PageScope } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { IModel } from '@genfeedai/contracts/interfaces';
import type { TableAction } from '@props/ui/display/table.props';
import { useQueryClient } from '@tanstack/react-query';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { ClipboardCopy, Wrench } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import ModelsList from '@/features/models/list/models-list';
import type { AdminModelsPageContentProps } from '@/features/models/props/models.props';
import ModelFixPromptFallbackDialog from './model-fix-prompt-fallback';
import ModelPricingAttentionPanel from './model-pricing-attention-panel';
import { ModelPricingToolbar } from './model-pricing-details';
import {
  ADMIN_MODEL_PRICING_QUERY_KEY,
  useAdminModelPricingReport,
} from './use-admin-model-pricing-report';
import { useAdminModelUsage } from './use-admin-model-usage';
import { canFixPricing, useFixModelPricing } from './use-fix-model-pricing';
import { useModelFixPrompt } from './use-model-fix-prompt';

const USAGE_PERIOD_DAYS = [7, 30, 90] as const;

export default function AdminModelsPageContent({
  type,
}: AdminModelsPageContentProps) {
  const t = useTranslations('pages.adminModelPricing');
  const queryClient = useQueryClient();
  const [usagePeriodDays, setUsagePeriodDays] = useState<number>(30);
  const usage = useAdminModelUsage(usagePeriodDays);
  const { data: report } = useAdminModelPricingReport();
  const { fixModel, isFixing } = useFixModelPricing();
  const {
    attentionCount,
    closeFallback,
    copyAuditPrompt,
    copyFixPrompt,
    fallback,
  } = useModelFixPrompt();
  const rowsById = useMemo(
    () => new Map((report?.rows ?? []).map((row) => [row.id, row])),
    [report],
  );
  const isModelPinned = useCallback(
    (model: IModel) => canFixPricing(rowsById.get(model.id)),
    [rowsById],
  );
  const rowActions = useMemo<TableAction<IModel>[]>(
    () => [
      {
        icon: <Wrench />,
        isDisabled: () => isFixing,
        isVisible: isModelPinned,
        onClick: (model) => void fixModel(model.id),
        tooltip: (model) => `${t('fixPricing')}: ${model.label}`,
      },
      {
        icon: <ClipboardCopy />,
        isVisible: isModelPinned,
        onClick: (model) => {
          const row = rowsById.get(model.id);
          if (row) void copyFixPrompt([row]);
        },
        tooltip: (model) => t('copyFixPromptFor', { label: model.label }),
      },
    ],
    [copyFixPrompt, fixModel, isFixing, isModelPinned, rowsById, t],
  );
  const refreshPricing = useCallback(
    () =>
      queryClient.invalidateQueries({
        queryKey: ADMIN_MODEL_PRICING_QUERY_KEY,
      }),
    [queryClient],
  );
  return (
    <ModelsList
      beforeList={
        <>
          <ModelPricingAttentionPanel
            onCopyFixPrompt={() => void copyFixPrompt()}
          />
          <ModelFixPromptFallbackDialog
            fallback={fallback}
            onClose={closeFallback}
          />
          <div className="mb-3 flex justify-end">
            <Select
              value={String(usagePeriodDays)}
              onValueChange={(value) => setUsagePeriodDays(Number(value))}
            >
              <SelectTrigger
                aria-label={t('usagePeriodLabel')}
                className="h-8 w-44"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {USAGE_PERIOD_DAYS.map((days) => (
                  <SelectItem key={days} value={String(days)}>
                    {t('usagePeriodOption', { days })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </>
      }
      usage={usage ?? undefined}
      getModelHref={(model) =>
        `${APP_ROUTES.ADMIN.AUTOMATION.MODELS}/${encodeURIComponent(model.id)}`
      }
      category={type}
      scope={PageScope.SUPERADMIN}
      onRefresh={refreshPricing}
      rowActions={rowActions}
      isModelPinned={isModelPinned}
      renderOverflow={(models) => (
        <ModelPricingToolbar
          hasAttention={attentionCount > 0}
          models={models}
          onCopyAuditPrompt={() => void copyAuditPrompt()}
          onCopyFixPrompt={() => void copyFixPrompt()}
        />
      )}
    />
  );
}
