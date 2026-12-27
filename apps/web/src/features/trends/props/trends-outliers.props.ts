import type { OutlierLibraryPostResponse } from '@genfeedai/contracts/interfaces';
import type { FilterMenuFacet } from '@genfeedai/props/ui/forms/filter-menu.props';

/** The Source facet of the outliers view, so a person can leave it. */
export interface TrendsOutliersProps {
  sourceFacet: Extract<FilterMenuFacet, { selection: 'single' }>;
  title: string;
}

export interface OutlierPostPlayerProps {
  isRemixAvailable: boolean;
  onRemix: (post: OutlierLibraryPostResponse) => void;
  post: OutlierLibraryPostResponse;
}
