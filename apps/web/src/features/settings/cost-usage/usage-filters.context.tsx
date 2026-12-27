'use client';

import {
  createContext,
  type ReactElement,
  type ReactNode,
  use,
  useMemo,
  useState,
} from 'react';

export const DEFAULT_USAGE_RANGE_DAYS = 30;

interface UsageFiltersValue {
  /** The brand picked in the filter; empty for every brand. */
  brandId: string;
  rangeDays: number;
  setBrandId: (brandId: string) => void;
  setRangeDays: (rangeDays: number) => void;
}

const UsageFiltersContext = createContext<UsageFiltersValue | null>(null);

/**
 * Overview, Generations and Workflow runs read one period and one brand, so
 * the filter stays set while the person moves between them.
 */
export function UsageFiltersProvider({
  children,
}: {
  children: ReactNode;
}): ReactElement {
  const [brandId, setBrandId] = useState('');
  const [rangeDays, setRangeDays] = useState(DEFAULT_USAGE_RANGE_DAYS);
  const value = useMemo(
    () => ({ brandId, rangeDays, setBrandId, setRangeDays }),
    [brandId, rangeDays],
  );

  return <UsageFiltersContext value={value}>{children}</UsageFiltersContext>;
}

export function useUsageFilters(): UsageFiltersValue {
  const value = use(UsageFiltersContext);
  if (!value) {
    throw new Error('useUsageFilters needs a UsageFiltersProvider above it.');
  }

  return value;
}
