import type { IPageTotals } from '@genfeedai/contracts/interfaces';
import type {
  IFilters,
  IFiltersState,
} from '@genfeedai/contracts/interfaces/utils/filters.interface';
import type { ContentProps } from '@props/layout/content.props';

export interface FoldersListModalsProps {
  totals: IPageTotals;
  onConfirm: () => void;
  scope: ContentProps['scope'];
}

export interface FoldersListState {
  query: IFilters;
  filters: IFiltersState;
}

export type FoldersListAction =
  | { type: 'SET_QUERY'; payload: IFilters }
  | { type: 'SET_FILTERS'; payload: IFiltersState }
  | {
      type: 'SET_FILTERS_AND_QUERY';
      payload: { filters: IFiltersState; query: IFilters };
    };

export interface FoldersColumnLabels {
  active: string;
  brand: string;
  label: string;
}
