'use client';

import {
  ButtonVariant,
  ModelCategory,
  ModelLifecycle,
  PricingType,
  QualityTier,
} from '@genfeedai/contracts';
import type { IModel } from '@genfeedai/contracts/interfaces';
import {
  getQualityTierForModel,
  getQualityTierLabel,
} from '@genfeedai/helpers/quality-routing.helper';
import { getModelProviderLabel } from '@genfeedai/helpers/ui/model-badge.helper';
import {
  CREDIT_VALUE_DOLLARS,
  resolveProviderCostUnits,
} from '@genfeedai/pricing';
import type { TableColumn } from '@props/ui/display/table.props';
import ModelSelectorCostBadge from '@ui/dropdowns/model-selector/ModelSelectorCostBadge';
import ModelSelectorQualityBar from '@ui/dropdowns/model-selector/ModelSelectorQualityBar';
import ModelAvatar from '@ui/models/ModelAvatar';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Switch } from '@ui/primitives/switch';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { LockKeyhole } from 'lucide-react';
import SystemUseCell from '@/features/models/components/models/SystemUseCell';
import TokenRatesLine from '@/features/models/components/models/TokenRatesLine';
import { isUnregisteredModel } from '@/features/models/helpers/system-use.helper';
import type { ModelsListUsage } from '@/features/models/props/models.props';

type ModelsTableTranslate = (
  key: string,
  values?: Record<string, string | number>,
) => string;

export type BuildModelsTableColumnsParams = {
  isAdminScope: boolean;
  isModelEnabled: (modelId: string) => boolean;
  isOnlyDefaultInCategory: (model: IModel) => boolean;
  handleAdminToggle: (model: IModel, field: 'isDefault') => void;
  handleLifecycleChange: (model: IModel, lifecycle: ModelLifecycle) => void;
  handleToggleModel: (model: IModel, enabled: boolean) => void;
  onOpenDetails: (model: IModel) => void;
  togglingModelId: string | null;
  translate: ModelsTableTranslate;
  /** Admin only: runs and vendor cost over a period; the columns show once loaded. */
  usage?: ModelsListUsage;
};

const REGISTRY_ONLY_COLUMNS = new Set([
  'cost',
  'isDefault',
  'lifecycle',
  'qualityTier',
  'usageRuns',
  'usageVendorCost',
]);

/** Outside the admin a phone keeps the name and the switch side by side. */
const WIDE_ONLY_CLASS = 'hidden md:table-cell';

const BREAKDOWN_PRICING_TYPES = new Set<string>([
  PricingType.FLAT,
  PricingType.PER_SECOND,
  PricingType.PER_MEGAPIXEL,
]);

function hasPositiveStoredCost(model: IModel): boolean {
  return Number.isFinite(model.cost) && model.cost > 0;
}

/**
 * Reviewed provider rates price a model that carries no stored credits (a
 * seeded row, or one whose rates depend on the generation settings).
 */
function isPricedByReviewedRates(model: IModel): boolean {
  return (
    model.hasReviewedPricing === true &&
    (model.pricingType === 'conditional' || !hasPositiveStoredCost(model))
  );
}

/** Paid rows with a missing or non-positive credit price stay off promotion. */
function isPaidModelPricingLocked(model: IModel): boolean {
  if (model.isFree === true) return false;
  if (isPricedByReviewedRates(model)) return false;
  if (model.pricingType === 'conditional') return true;
  return !hasPositiveStoredCost(model);
}

function isPromotedLifecycle(lifecycle: ModelLifecycle): boolean {
  return (
    lifecycle === ModelLifecycle.AVAILABLE ||
    lifecycle === ModelLifecycle.RECOMMENDED
  );
}

function hasPositiveFiniteCost(
  value: number | null | undefined,
): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function hasBreakdownPricingType(
  pricingType: string | null | undefined,
): boolean {
  if (pricingType == null || pricingType.length === 0) {
    return true;
  }

  return BREAKDOWN_PRICING_TYPES.has(pricingType);
}

function formatUsdAmount(amount: number): string {
  const rounded = Math.round(amount * 1e8) / 1e8;

  return rounded.toLocaleString('en-US', {
    currency: 'USD',
    maximumFractionDigits: 8,
    minimumFractionDigits: 2,
    style: 'currency',
  });
}

function formatPricingBasis(
  model: IModel,
  units: number,
  translate: ModelsTableTranslate,
): string | null {
  if (model.pricingType === PricingType.PER_SECOND) {
    return translate('table.costBasisPerSecond', {
      duration: units.toLocaleString('en-US'),
      unit:
        units === 1
          ? translate('table.secondUnit')
          : translate('table.secondsUnit'),
    });
  }

  if (model.pricingType === PricingType.PER_MEGAPIXEL) {
    return translate('table.costBasisPerMegapixel', {
      units: units.toLocaleString('en-US'),
    });
  }

  return null;
}

function formatAdminCostTooltip(
  model: IModel,
  translate: ModelsTableTranslate,
): string {
  if (model.isFree === true) {
    return translate('table.costFree');
  }

  if (isPaidModelPricingLocked(model)) {
    return `${translate('table.pricingUnavailable')}. ${translate(
      'table.pricingLockedReason',
    )}`;
  }

  if (isPricedByReviewedRates(model))
    return translate('table.variablePricingDescription');

  const providerCostUsd = model.providerCostUsd;
  const credits = Number.isFinite(model.cost)
    ? model.cost.toLocaleString('en-US')
    : '';

  if (
    !hasBreakdownPricingType(model.pricingType) ||
    !hasPositiveFiniteCost(providerCostUsd) ||
    !hasPositiveFiniteCost(model.cost)
  ) {
    return translate('table.providerBreakdownUnavailable', { credits });
  }

  // Canonical one-megapixel unit. Dimensions are not inferred.
  const units = resolveProviderCostUnits(
    model.pricingType,
    model.defaultDuration,
  );
  const providerUsd = providerCostUsd * units;
  const totalUsd = model.cost * CREDIT_VALUE_DOLLARS;
  const equation = translate('table.costBreakdown', {
    base: formatUsdAmount(providerUsd),
    credits,
    margin: formatUsdAmount(totalUsd - providerUsd),
    total: formatUsdAmount(totalUsd),
  });
  const basis = formatPricingBasis(model, units, translate);

  return basis ? `${equation} ${basis}` : equation;
}

function ModelLifecycleControl({
  model,
  isDisabled,
  onChange,
  translate,
}: {
  isDisabled: boolean;
  model: IModel;
  onChange: (lifecycle: ModelLifecycle) => void;
  translate: ModelsTableTranslate;
}) {
  const lifecycle = model.lifecycle ?? ModelLifecycle.AVAILABLE;
  const isPricingLocked = isPaidModelPricingLocked(model);
  const pricingLockedReason = isPricingLocked
    ? translate('table.pricingLockedReason')
    : undefined;

  return (
    <div className="flex min-w-32 flex-col gap-1">
      <Select
        disabled={isDisabled}
        value={lifecycle}
        onValueChange={(value) => {
          const next = value as ModelLifecycle;
          if (isPricingLocked && isPromotedLifecycle(next)) {
            return;
          }
          onChange(next);
        }}
      >
        <SelectTrigger
          aria-description={pricingLockedReason}
          aria-label={`Lifecycle for ${model.label}`}
          className="w-full min-w-32"
          title={pricingLockedReason}
        >
          <span className="flex min-w-0 items-center gap-2">
            {isPricingLocked ? (
              <LockKeyhole
                aria-hidden="true"
                className="size-3.5 shrink-0 text-muted-foreground"
              />
            ) : null}
            <SelectValue />
          </span>
        </SelectTrigger>
        <SelectContent>
          {Object.values(ModelLifecycle).map((value) => (
            <SelectItem
              key={value}
              disabled={isPricingLocked && isPromotedLifecycle(value)}
              value={value}
            >
              {value.charAt(0) + value.slice(1).toLowerCase()}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** A text model billed per token is priced by its two rates, not by credits. */
function hasTokenRates(model: IModel): boolean {
  return (
    model.category === ModelCategory.TEXT &&
    hasPositiveFiniteCost(model.inputCostPerMillionTokens) &&
    hasPositiveFiniteCost(model.outputCostPerMillionTokens)
  );
}

function formatModelCreditCost(
  model: IModel,
  translate: ModelsTableTranslate,
): string {
  if (model.isFree) {
    return 'Free';
  }

  if (isPricedByReviewedRates(model)) return translate('table.variablePricing');

  if (!hasPositiveStoredCost(model)) return 'Unresolved';

  return model.cost.toLocaleString('en-US');
}

function formatModelQuality(qualityTier: QualityTier): string {
  return qualityTier === QualityTier.BASIC
    ? 'Basic'
    : getQualityTierLabel(qualityTier);
}

/**
 * Confidence of the typed category decision taken at discovery (#4869).
 * Seeded rows and deterministic keyword answers carry none, and show nothing.
 */
function formatCategoryConfidence(model: IModel): string | null {
  const confidence = model.categoryConfidence;

  if (typeof confidence !== 'number' || !Number.isFinite(confidence)) {
    return null;
  }

  return `${Math.round(confidence * 100)}% confidence`;
}

export function buildModelsTableColumns({
  isAdminScope,
  isModelEnabled,
  isOnlyDefaultInCategory,
  handleAdminToggle,
  handleLifecycleChange,
  handleToggleModel,
  onOpenDetails,
  togglingModelId,
  translate,
  usage,
}: BuildModelsTableColumnsParams): TableColumn<IModel>[] {
  const getRegistryStatus = (model: IModel) => {
    if (model.lifecycle === ModelLifecycle.LEGACY) {
      return {
        variant: 'warning' as const,
        label: translate('table.legacyStatus'),
      };
    }

    if (model.reviewStatus === 'rejected') {
      return {
        variant: 'destructive' as const,
        label: translate('table.rejectedStatus'),
      };
    }

    if (model.isDiscovered && !model.isActive) {
      return {
        variant: 'info' as const,
        label: translate('table.pendingStatus'),
      };
    }

    if (model.isDiscovered) {
      return {
        variant: 'success' as const,
        label: translate('table.approvedStatus'),
      };
    }

    return {
      variant: 'secondary' as const,
      label: translate('table.seededStatus'),
    };
  };

  const columns: TableColumn<IModel>[] = [
    {
      header: translate('table.labelHeader'),
      key: 'label',
      sortable: true,
      render: (model: IModel) => (
        <div className="flex min-w-0 items-center gap-3">
          <ModelAvatar model={model} isProviderVisible={!isAdminScope} />
          <div className="min-w-0">
            {/* Outside the admin the row opens the model in the sidebar. */}
            {isAdminScope && !isUnregisteredModel(model) ? (
              <Button
                variant={ButtonVariant.UNSTYLED}
                withWrapper={false}
                textTransform="none"
                className="text-left font-medium text-foreground hover:underline"
                ariaLabel={`View details for ${model.label}`}
                onClick={() => onOpenDetails(model)}
              >
                {model.label}
              </Button>
            ) : (
              <span className="font-medium text-foreground">{model.label}</span>
            )}
            {formatCategoryConfidence(model) ? (
              <span className="block text-2xs text-muted-foreground">
                {formatCategoryConfidence(model)}
              </span>
            ) : null}
          </div>
        </div>
      ),
      subtext: isAdminScope ? undefined : (model: IModel) => model.description,
    },
    ...(isAdminScope
      ? [
          {
            header: translate('table.providerHeader'),
            key: 'provider',
            sortable: true,
            render: (model: IModel) =>
              model.provider ? (
                <Badge>{getModelProviderLabel(model.provider)}</Badge>
              ) : (
                <span className="text-muted-foreground">-</span>
              ),
          },
          {
            header: translate('table.registryHeader'),
            key: 'reviewStatus',
            sortable: true,
            render: (model: IModel) => {
              if (isUnregisteredModel(model)) {
                return (
                  <Badge variant="warning">
                    {translate('table.notInCatalog')}
                  </Badge>
                );
              }
              const status = getRegistryStatus(model);
              return <Badge variant={status.variant}>{status.label}</Badge>;
            },
          },
          {
            header: translate('table.systemUseHeader'),
            key: 'systemUse',
            render: (model: IModel) => <SystemUseCell modelKey={model.key} />,
          },
        ]
      : []),
    {
      className: isAdminScope ? undefined : WIDE_ONLY_CLASS,
      header: translate('table.qualityHeader'),
      key: 'qualityTier',
      sortable: true,
      render: (model: IModel) => {
        const qualityTier =
          model.qualityTier ??
          getQualityTierForModel(model.key, model.category);

        return (
          <div className="flex items-center gap-2">
            <ModelSelectorQualityBar qualityTier={qualityTier} />
            <span className="text-xs text-muted-foreground">
              {formatModelQuality(qualityTier)}
            </span>
          </div>
        );
      },
    },
    {
      className: isAdminScope ? undefined : WIDE_ONLY_CLASS,
      header: translate('table.costHeader'),
      key: 'cost',
      sortable: true,
      render: (model: IModel) => {
        const isShowingTokenRates = isAdminScope && hasTokenRates(model);
        // With no credit price of its own, the token rates are the whole price.
        const isTokenRatesOnly =
          isShowingTokenRates && !model.isFree && !hasPositiveStoredCost(model);
        const breakdown = isAdminScope
          ? formatAdminCostTooltip(model, translate)
          : null;
        const cost = (
          <span
            className="rounded-sm text-xs tabular-nums text-muted-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            tabIndex={breakdown ? 0 : undefined}
          >
            {formatModelCreditCost(model, translate)}
          </span>
        );
        const creditPrice = breakdown ? (
          <SimpleTooltip
            contentClassName="max-w-sm whitespace-normal text-left font-normal"
            label={breakdown}
          >
            {cost}
          </SimpleTooltip>
        ) : (
          cost
        );

        return (
          <div className="flex items-center gap-2 whitespace-nowrap">
            {!isAdminScope && model.costTier ? (
              <ModelSelectorCostBadge costTier={model.costTier} />
            ) : null}
            {isTokenRatesOnly ? null : creditPrice}
            {isShowingTokenRates ? (
              <div className="text-xs tabular-nums text-muted-foreground">
                <TokenRatesLine
                  inputCostPerMillionTokens={
                    model.inputCostPerMillionTokens ?? null
                  }
                  labels={{
                    inputOutput: translate('table.costTokenRates'),
                    perMillionTokens: translate('table.costPerMillionTokens'),
                    unresolved: translate('table.costUnresolved'),
                  }}
                  outputCostPerMillionTokens={
                    model.outputCostPerMillionTokens ?? null
                  }
                />
              </div>
            ) : null}
          </div>
        );
      },
    },
    ...(isAdminScope && usage
      ? [
          {
            header: translate('table.usageRunsHeader', {
              days: usage.periodDays,
            }),
            key: 'usageRuns',
            render: (model: IModel) => (
              <span className="text-xs tabular-nums text-muted-foreground">
                {(
                  usage.byModelId.get(model.id)?.generations ?? 0
                ).toLocaleString('en-US')}
              </span>
            ),
          },
          {
            header: translate('table.usageVendorCostHeader', {
              days: usage.periodDays,
            }),
            key: 'usageVendorCost',
            render: (model: IModel) => (
              <span className="text-xs tabular-nums text-muted-foreground">
                {formatUsdAmount(
                  usage.byModelId.get(model.id)?.vendorCostUsd ?? 0,
                )}
              </span>
            ),
          },
        ]
      : []),
    ...(isAdminScope
      ? [
          {
            header: translate('table.lifecycleHeader'),
            key: 'lifecycle',
            sortable: true,
            render: (model: IModel) => (
              <ModelLifecycleControl
                model={model}
                isDisabled={togglingModelId === model.id}
                onChange={(lifecycle) =>
                  handleLifecycleChange(model, lifecycle)
                }
                translate={translate}
              />
            ),
          },
          {
            header: translate('table.defaultHeader'),
            key: 'isDefault',
            sortable: true,
            render: (model: IModel) => (
              <Switch
                isChecked={model.isDefault}
                isDisabled={
                  !!(
                    model.lifecycle !== ModelLifecycle.RECOMMENDED ||
                    !model.isActive ||
                    isOnlyDefaultInCategory(model) ||
                    togglingModelId === model.id ||
                    isPaidModelPricingLocked(model)
                  )
                }
                onChange={() => handleAdminToggle(model, 'isDefault')}
              />
            ),
          },
        ]
      : [
          {
            header: '',
            key: 'enabled',
            render: (model: IModel) => {
              const isEnabled = isModelEnabled(model.id);
              const isToggling = togglingModelId === model.id;

              return (
                <Switch
                  aria-label={model.label}
                  isChecked={isEnabled}
                  onChange={() => handleToggleModel(model, !isEnabled)}
                  isDisabled={
                    isToggling ||
                    (model.isDefault && isEnabled) ||
                    (isPaidModelPricingLocked(model) && !isEnabled)
                  }
                />
              );
            },
          },
        ]),
  ];

  // A pinned model the registry has no row for has no price, quality or
  // lifecycle to show or edit.
  return columns.map((column) => {
    const { render } = column;
    if (!render || !REGISTRY_ONLY_COLUMNS.has(String(column.key)))
      return column;
    return {
      ...column,
      render: (model: IModel) =>
        isUnregisteredModel(model) ? (
          <span className="text-muted-foreground">-</span>
        ) : (
          render(model)
        ),
    };
  });
}
