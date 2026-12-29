import type { TrendItem } from '@props/trends/trends-page.props';
import type { TableRowLink } from '@props/ui/display/table.props';
import type { ComponentType, CSSProperties } from 'react';

type PlatformConfigEntry = {
  icon?: ComponentType<{
    className?: string;
    style?: CSSProperties;
  }>;
  label?: string;
  color?: string;
};

export type Props = {
  /** Whether a row opens the trend in the sidebar, or else its page. */
  hasRowSidebar?: boolean;
  isLoadingTrends: boolean;
  relevance: 'brand' | 'market';
  trendingTopics: TrendItem[];
  platformConfigLookup: Record<string, PlatformConfigEntry>;
  getRowLink: (item: TrendItem) => TableRowLink;
};
