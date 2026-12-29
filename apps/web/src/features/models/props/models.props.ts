import {
  ModelCategory,
  ModelLifecycle,
  ModelProvider,
  type PageScope,
  SystemModelPinStatus,
} from '@genfeedai/contracts';
import type { IModel } from '@genfeedai/contracts/interfaces';
import type { TableAction } from '@props/ui/display/table.props';
import type { ReactNode } from 'react';

export const ADMIN_MODEL_TYPE_TABS = [
  { label: 'Active', value: 'active' },
  { label: 'Image', value: 'image' },
  { label: 'Video', value: 'video' },
  { label: 'Music', value: 'music' },
  { label: 'Text', value: 'text' },
  { label: 'Other', value: 'other' },
  { label: 'All', value: 'all' },
] as const;

export type AdminModelType = (typeof ADMIN_MODEL_TYPE_TABS)[number]['value'];

function isAdminModelType(value: string): value is AdminModelType {
  return ADMIN_MODEL_TYPE_TABS.some((tab) => tab.value === value);
}

export function resolveAdminModelType(
  value?: string | string[],
): AdminModelType {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw && isAdminModelType(raw) ? raw : 'active';
}

/** Admin only: what each model ran and cost the vendor over a period. */
export interface ModelsListUsage {
  periodDays: number;
  byModelId: ReadonlyMap<
    string,
    { generations: number; vendorCostUsd: number }
  >;
}

/** Labels the caller translates from its own page namespace. */
interface TokenRatesLineLabels {
  inputOutput: string;
  perMillionTokens: string;
  unresolved: string;
}

export interface TokenRatesLineProps {
  inputCostPerMillionTokens: number | null;
  labels: TokenRatesLineLabels;
  outputCostPerMillionTokens: number | null;
}

export interface ModelsListProps {
  /**
   * Staff only: the customer whose models are listed and switched, instead of
   * the organization the person is in.
   */
  customerOrganizationId?: string;
  type?: string;
  category?: string;
  onRefreshRegister?: (fn: (() => Promise<void>) | null) => void;
  onPricingDetails?: (model: IModel) => void;
  getModelHref?: (model: IModel) => string;
  renderExpandedRow?: (model: IModel) => ReactNode | undefined;
  /** The page's "..." menu, built from the loaded models. */
  renderOverflow?: (models: IModel[]) => ReactNode;
  /** Admin only: row actions placed before edit and delete, e.g. "Fix pricing". */
  rowActions?: TableAction<IModel>[];
  /**
   * Admin only: models that need an operator come first, ahead of the sort
   * order, so required work is not buried on a later page.
   */
  isModelPinned?: (model: IModel) => boolean;
  beforeList?: ReactNode;
  /** Admin only: the period control, shown in the page header. */
  dateRange?: ReactNode;
  onRefresh?: () => Promise<unknown>;
  scope?: PageScope;
  /** Admin only: adds the runs and vendor cost columns once loaded. */
  usage?: ModelsListUsage;
}

/** Models the system does not pin to an operation. */
export const SYSTEM_USE_NONE = 'none';

export type AdminSystemUseFilter =
  | SystemModelPinStatus
  | typeof SYSTEM_USE_NONE;

/** Legacy and retired models stay hidden until the operator asks for them. */
const DEFAULT_ADMIN_MODEL_LIFECYCLES: ModelLifecycle[] = [
  ModelLifecycle.RECOMMENDED,
  ModelLifecycle.AVAILABLE,
];

export const ADMIN_SYSTEM_USE_FILTERS: AdminSystemUseFilter[] = [
  SystemModelPinStatus.UPGRADE,
  SystemModelPinStatus.REVIEW,
  SystemModelPinStatus.UNVERIFIED,
  SystemModelPinStatus.CURRENT,
  SYSTEM_USE_NONE,
];

export function resolveAdminModelFilters(
  params: URLSearchParams,
  legacyType?: string,
) {
  const categories = params
    .getAll('category')
    .filter((value) =>
      Object.values(ModelCategory).some((category) => category === value),
    );
  if (
    !params.has('category') &&
    legacyType &&
    Object.values(ModelCategory).some((value) => value === legacyType)
  )
    categories.push(legacyType);
  if (!params.has('category') && legacyType === 'other')
    categories.push(
      ModelCategory.TEXT,
      ModelCategory.IMAGE_EDIT,
      ModelCategory.VIDEO_EDIT,
      ModelCategory.IMAGE_UPSCALE,
      ModelCategory.VIDEO_UPSCALE,
      ModelCategory.VOICE,
    );
  const providers = params
    .getAll('provider')
    .filter((value) =>
      Object.values(ModelProvider).some((provider) => provider === value),
    );
  const statuses = params.has('status')
    ? params
        .getAll('status')
        .filter((value) => value === 'active' || value === 'inactive')
    : legacyType === 'active'
      ? ['active']
      : [];
  // No lifecycle param means the default; `all` is an explicit "show every stage",
  // and so is the legacy All tab.
  const lifecycles = params.has('lifecycle')
    ? params
        .getAll('lifecycle')
        .filter((value): value is ModelLifecycle =>
          Object.values(ModelLifecycle).some((entry) => entry === value),
        )
    : legacyType === 'all'
      ? []
      : DEFAULT_ADMIN_MODEL_LIFECYCLES;
  const systemUse = params
    .getAll('system')
    .filter((value): value is AdminSystemUseFilter =>
      ADMIN_SYSTEM_USE_FILTERS.some((entry) => entry === value),
    );
  return { categories, lifecycles, providers, statuses, systemUse };
}

export interface AdminModelsFiltersProps {
  category?: string;
  /** Sits inside the search field's trailing edge. */
  isAttached?: boolean;
}
export interface AdminModelsToolbarProps extends AdminModelsFiltersProps {
  children: ReactNode;
  dateRange?: ReactNode;
  overflow?: ReactNode;
  isRefreshing: boolean;
  onRefresh: () => void;
  onSearch: (value: string) => void;
  searchTerm: string;
}
export interface ModelPricingDetailsProps {
  modelId: string;
}
export interface ModelPricingToolbarProps {
  hasAttention: boolean;
  models: IModel[];
  onCopyAuditPrompt: () => void;
  onCopyFixPrompt: () => void;
}
export interface AdminModelsPageContentProps {
  type: AdminModelType;
}
