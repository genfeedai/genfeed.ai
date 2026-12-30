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

/** The admin list's filters from the address: active, current models by default. */
export function resolveAdminModelFilters(params: URLSearchParams) {
  const categories = params
    .getAll('category')
    .filter((value) =>
      Object.values(ModelCategory).some((category) => category === value),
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
    : ['active'];
  // No lifecycle param means the default; `all` is an explicit "show every stage".
  const lifecycles = params.has('lifecycle')
    ? params
        .getAll('lifecycle')
        .filter((value): value is ModelLifecycle =>
          Object.values(ModelLifecycle).some((entry) => entry === value),
        )
    : DEFAULT_ADMIN_MODEL_LIFECYCLES;
  const systemUse = params
    .getAll('system')
    .filter((value): value is AdminSystemUseFilter =>
      ADMIN_SYSTEM_USE_FILTERS.some((entry) => entry === value),
    );
  return { categories, lifecycles, providers, statuses, systemUse };
}

export interface AdminModelsFiltersProps {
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
