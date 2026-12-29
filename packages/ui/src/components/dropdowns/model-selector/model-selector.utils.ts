import {
  type CostTier,
  ModelLifecycle,
  QualityTier,
  SpeedTier,
} from '@genfeedai/contracts';
import {
  COST_TIER_DISPLAY,
  extractBrandFromKey,
  formatCreditBalanceExact,
  formatCreditCost,
  GENERATION_CHOICE_IDS,
  getBrandConfig,
  isModelChoiceType,
  isWritingChoiceType,
  type ModelChoiceSelection,
  resolveGenerationChoice,
  resolveGenerationChoices,
  resolveWritingChoiceModelKey,
} from '@genfeedai/contracts/constants';
import { SYSTEM_MODEL_PINS } from '@genfeedai/contracts/constants/system-model-pins.constant';
import type { IModel } from '@genfeedai/contracts/interfaces';
import { getModelBrandIcon } from '@genfeedai/helpers/ui/icons/model-brand-icon';
import type {
  ModelChoiceOptionsProps,
  ModelChoiceRow,
  ModelChoiceSelectionInput,
  ModelSelectorCapability,
  ModelSelectorOption,
} from '@genfeedai/props/ui/model-selector/model-selector.props';
import { Film, Images, Layers, Volume2, Wand2, Zap } from 'lucide-react';

const SEPARATOR_RUN_PATTERN = /[-_\s]+/;
const DECIMAL_NUMBER_PATTERN = /^\d+(?:\.\d+)?$/;
const TRAILING_PARENTHETICAL_PATTERN = /\s*\(([^)]+)\)\s*$/;
const MODEL_FAMILY_VERSION_PATTERN = /^(.+?)-(\d+(?:\.\d+)?)(?:-(.+))?$/i;

const KNOWN_VARIANT_SUFFIXES = new Set([
  'avatar',
  'balanced',
  'base',
  'dev',
  'edit',
  'fast',
  'flash',
  'high',
  'i2v',
  'klein',
  'lite',
  'lora',
  'max',
  'mini',
  'preview',
  'pro',
  'pulid',
  'quality',
  'refiner',
  'slow',
  'standard',
  't2v',
  'turbo',
  'ultra',
  'upscale',
]);

function titleCaseToken(value: string): string {
  return value
    .split(SEPARATOR_RUN_PATTERN)
    .reduce<string[]>((acc, token) => {
      if (token) {
        acc.push(
          token.length <= 3 && token === token.toUpperCase()
            ? token
            : token.charAt(0).toUpperCase() + token.slice(1).toLowerCase(),
        );
      }
      return acc;
    }, [])
    .join(' ');
}

function formatVersion(version: string): string {
  return version.includes('.') ? version : `${version}.0`;
}

function humanizeSlug(slug: string): string {
  return slug
    .split('-')
    .reduce<string[]>((acc, token) => {
      if (token) {
        acc.push(
          DECIMAL_NUMBER_PATTERN.test(token)
            ? formatVersion(token)
            : titleCaseToken(token),
        );
      }
      return acc;
    }, [])
    .join(' ');
}

function getModelSlug(modelKey: string): string {
  const slashIndex = modelKey.indexOf('/');
  return slashIndex >= 0 ? modelKey.slice(slashIndex + 1) : modelKey;
}

function getFallbackFamilyLabel(label: string): string {
  return label.replace(TRAILING_PARENTHETICAL_PATTERN, '').trim() || label;
}

/**
 * The list is flat. Family and variant are parsed so siblings sort next to each other and so a search for the
 * family name ("veo") surfaces every variant.
 */
export function parseModelFamilyAndVariant(
  model: Pick<IModel, 'key' | 'label'>,
): {
  familyKey: string;
  familyLabel: string;
  variantLabel: string;
} {
  const brandSlug = extractBrandFromKey(model.key);
  const modelSlug = getModelSlug(model.key);

  const versionMatch = modelSlug.match(MODEL_FAMILY_VERSION_PATTERN);
  if (versionMatch) {
    const [, baseSlug, version, suffix] = versionMatch;
    return {
      familyKey: `${brandSlug}:${baseSlug}`,
      familyLabel: humanizeSlug(baseSlug),
      variantLabel: suffix
        ? `${formatVersion(version)} ${titleCaseToken(suffix)}`
        : formatVersion(version),
    };
  }

  const stripped = stripKnownVariantSuffixes(modelSlug);
  if (stripped) {
    return {
      familyKey: `${brandSlug}:${stripped.familySlug}`,
      familyLabel: humanizeSlug(stripped.familySlug),
      variantLabel: stripped.variantLabel,
    };
  }

  return {
    familyKey: `${brandSlug}:${modelSlug}`,
    familyLabel: getFallbackFamilyLabel(model.label),
    variantLabel: 'Base',
  };
}

function stripKnownVariantSuffixes(modelSlug: string): {
  familySlug: string;
  variantLabel: string;
} | null {
  const tokens = modelSlug.split('-').filter(Boolean);
  const variantTokens: string[] = [];

  while (
    tokens.length > 1 &&
    KNOWN_VARIANT_SUFFIXES.has(tokens[tokens.length - 1]?.toLowerCase() ?? '')
  ) {
    const token = tokens.pop();
    if (token) {
      variantTokens.unshift(token);
    }
  }

  if (variantTokens.length === 0) {
    return null;
  }

  return {
    familySlug: tokens.join('-'),
    variantLabel: variantTokens.map((token) => titleCaseToken(token)).join(' '),
  };
}

export function transformModelsToOptions(
  models: readonly IModel[],
  favoriteModelKeys: string[],
): ModelSelectorOption[] {
  const favoritesSet = new Set(favoriteModelKeys);

  return models.map((model) => {
    const brandSlug = extractBrandFromKey(model.key);
    const brandConfig = getBrandConfig(brandSlug);
    const family = parseModelFamilyAndVariant(model);

    return {
      brandColor: brandConfig.color,
      brandIcon: getModelBrandIcon(brandConfig.iconKey),
      brandLabel: brandConfig.label,
      brandSlug,
      costTier: model.costTier as CostTier | undefined,
      familyKey: family.familyKey,
      familyLabel: family.familyLabel,
      // `isLegacy` is the operator's "hide this row" flag, not a restatement of
      // the lifecycle: a curated LEGACY row keeps `isLegacy: false` so it stays
      // selectable. Both still earn the Legacy pill, as does a retired row.
      isDeprecated:
        model.lifecycle === ModelLifecycle.LEGACY ||
        model.lifecycle === ModelLifecycle.RETIRED ||
        model.isLegacy === true,
      isFavorite: favoritesSet.has(model.key),
      model,
      lifecycle:
        model.lifecycle ??
        (model.isLegacy
          ? ModelLifecycle.LEGACY
          : model.isDefault || model.isHighlighted
            ? ModelLifecycle.RECOMMENDED
            : ModelLifecycle.AVAILABLE),
      variantLabel: family.variantLabel,
    };
  });
}

export function buildPricingLabel(model: IModel): string {
  switch (model.pricingType) {
    case 'per-megapixel':
      return `${model.costPerUnit ?? 0}/MP`;
    case 'per-second':
      return `${model.costPerUnit ?? 0}/sec`;
    default:
      return model.cost ? `${model.cost}` : '';
  }
}

export function formatModelCostLabel(
  model: Pick<IModel, 'cost' | 'isFree'> | undefined,
): string {
  if (model?.isFree) {
    return 'Free';
  }
  if (model && Number.isFinite(model.cost) && model.cost > 0) {
    return formatCreditCost(model.cost, { unit: 'credits' });
  }
  return 'Pricing unavailable';
}

export function isModelCreditLocked(
  cost: number | null | undefined,
  creditsAvailable: number | null | undefined,
): boolean {
  if (
    typeof creditsAvailable !== 'number' ||
    !Number.isFinite(creditsAvailable)
  ) {
    return false;
  }

  const normalizedCost =
    typeof cost === 'number' && Number.isFinite(cost) ? cost : 0;
  return normalizedCost > creditsAvailable;
}

export function getModelCreditLockReason(
  cost: number | null | undefined,
  creditsAvailable: number | null | undefined,
): string | undefined {
  if (!isModelCreditLocked(cost, creditsAvailable)) {
    return undefined;
  }

  return `Needs ${formatCreditCost(cost as number)} credits (you have ${formatCreditBalanceExact(creditsAvailable as number)})`;
}

export function getCostTierDisplay(
  costTier?: CostTier,
): { symbol: string; colorClass: string } | null {
  if (!costTier) {
    return null;
  }
  return COST_TIER_DISPLAY[costTier] ?? null;
}

const QUALITY_TIER_LEVEL: Record<QualityTier, number> = {
  [QualityTier.BASIC]: 1,
  [QualityTier.STANDARD]: 2,
  [QualityTier.HIGH]: 3,
  [QualityTier.ULTRA]: 4,
};

export function getQualityTierLevel(qualityTier?: QualityTier): number {
  if (!qualityTier) {
    return 0;
  }
  return QUALITY_TIER_LEVEL[qualityTier] ?? 0;
}

export function hasModelAudio(model: IModel): boolean {
  return model.hasSpeech === true || model.hasAudioToggle === true;
}

/**
 * Capabilities the row shows as icons. Audio and speed are the two facts that
 * change which model an operator picks at a glance — everything else stays in
 * the hover spec so the row can hold one line.
 */
export function getModelRowCapabilities(
  model: IModel,
): ModelSelectorCapability[] {
  const capabilities: ModelSelectorCapability[] = [];

  if (hasModelAudio(model)) {
    capabilities.push({ icon: Volume2, id: 'audio', label: 'Audio' });
  }

  if (model.speedTier === SpeedTier.FAST) {
    capabilities.push({ icon: Zap, id: 'fast', label: 'Fast' });
  }

  return capabilities;
}

/** The full capability set, shown as chips inside the hover spec panel. */
export function getModelSpecCapabilities(
  model: IModel,
): ModelSelectorCapability[] {
  const capabilities = getModelRowCapabilities(model);

  if (model.hasEndFrame) {
    capabilities.push({ icon: Film, id: 'end-frame', label: 'End frame' });
  }

  if (model.hasInterpolation) {
    capabilities.push({
      icon: Layers,
      id: 'interpolation',
      label: 'Interpolation',
    });
  }

  if (typeof model.maxReferences === 'number' && model.maxReferences > 0) {
    capabilities.push({
      icon: Images,
      id: 'references',
      label: `${model.maxReferences} reference${model.maxReferences === 1 ? '' : 's'}`,
    });
  }

  if (model.hasResolutionOptions) {
    capabilities.push({
      icon: Wand2,
      id: 'resolutions',
      label: 'Resolution options',
    });
  }

  return capabilities;
}

export function buildModelSearchText(option: ModelSelectorOption): string {
  return [
    option.model.label,
    option.brandLabel,
    option.familyLabel,
    option.variantLabel,
    option.model.description ?? '',
  ]
    .join(' ')
    .toLowerCase();
}

export function matchesModelSearch(
  option: ModelSelectorOption,
  normalizedSearchTerm: string,
): boolean {
  return buildModelSearchText(option).includes(normalizedSearchTerm);
}

/**
 * Ranked flat order: brand, then family, then variant. Variants of one family
 * stay adjacent without needing a header to hold them together.
 */
export function sortModelOptions(
  options: ModelSelectorOption[],
): ModelSelectorOption[] {
  return [...options].sort((left, right) => {
    const byBrand = left.brandLabel.localeCompare(right.brandLabel);
    if (byBrand !== 0) {
      return byBrand;
    }

    const byFamily = left.familyLabel.localeCompare(right.familyLabel);
    if (byFamily !== 0) {
      return byFamily;
    }

    return left.variantLabel.localeCompare(right.variantLabel, undefined, {
      numeric: true,
    });
  });
}

/** Saved selections can still hold a key the registry has since renamed. */
export function findModelByKey(
  models: readonly IModel[],
  modelKey: string,
): IModel | undefined {
  return modelKey
    ? models.find(
        (model) => model.key === modelKey || model.aliases?.includes(modelKey),
      )
    : undefined;
}

/**
 * What the picker shows as selected. A choice no available model can serve is
 * not shown: the run falls back to the model key (or Auto), so the control
 * says that too. Until the catalog loads the choice is taken at its word.
 */
export function toModelChoiceSelection({
  choiceId,
  hasImageInput = false,
  modelKey,
  models,
  type,
}: ModelChoiceSelectionInput): ModelChoiceSelection {
  const isChoiceServed =
    isModelChoiceType(type) &&
    (models.length === 0 ||
      resolveGenerationChoice(type, choiceId, models, { hasImageInput }) !==
        undefined);
  return choiceId && isChoiceServed
    ? { choiceId, modelKey: '' }
    : { choiceId: '', modelKey };
}

/**
 * Text is billed by length, so it has no price per result to show and no
 * balance to check a single result against.
 */
export function isTextChoiceType(type: string): boolean {
  return type === 'conversation' || isWritingChoiceType(type);
}

/** The results on offer for a type, each with the model it runs today. */
export function getModelChoiceRows({
  creditsAvailable,
  hasImageInput = false,
  models,
  type,
}: Pick<
  ModelChoiceOptionsProps,
  'creditsAvailable' | 'hasImageInput' | 'models' | 'type'
>): ModelChoiceRow[] {
  if (isWritingChoiceType(type)) {
    return GENERATION_CHOICE_IDS[type].flatMap((id) => {
      const modelKey = resolveWritingChoiceModelKey(id);
      const pin = SYSTEM_MODEL_PINS.find((item) => item.modelKey === modelKey);
      return pin
        ? [{ id, modelKey: pin.modelKey, modelLabel: pin.modelLabel }]
        : [];
    });
  }
  if (!isModelChoiceType(type)) {
    return [];
  }
  return resolveGenerationChoices(type, models, { hasImageInput }).map(
    ({ id, model }) =>
      isTextChoiceType(type)
        ? { id, modelKey: model.key, modelLabel: model.label }
        : {
            costLabel: formatModelCostLabel(model),
            id,
            lockReason: getModelCreditLockReason(model.cost, creditsAvailable),
            modelKey: model.key,
            modelLabel: model.label,
          },
  );
}
