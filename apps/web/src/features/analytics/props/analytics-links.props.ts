import type {
  LinkClickTotals,
  LinkResults,
  TrackedLink,
} from '@genfeedai/contracts/interfaces';

export interface CreateLinkModalProps {
  brandId?: string;
  onClose: () => void;
  onCreated: (link: TrackedLink) => void;
}

export interface LinkClicksChartProps {
  days: LinkResults['clicksByDate'];
  endDate: string | null;
  startDate: string | null;
}

export interface LinkRankingTableProps<TRow extends LinkClickTotals> {
  getHref?: (row: TRow) => string | undefined;
  getKey: (row: TRow) => string;
  getLabel: (row: TRow) => string;
  isLoading: boolean;
  label: string;
  nameHeader: string;
  rows: TRow[];
}

export interface LinkResultsPanelProps {
  endDate: string | null;
  isLoading: boolean;
  linkCount: number;
  results: LinkResults | undefined;
  startDate: string | null;
}
