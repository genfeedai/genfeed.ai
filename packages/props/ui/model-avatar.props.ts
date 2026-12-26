import type { IModel } from '@genfeedai/contracts/interfaces';

export interface ModelAvatarProps {
  /** The media-type badge on the avatar's corner. */
  isCategoryVisible?: boolean;
  /** Off where the cover already shows beside it, so the logo names the maker. */
  isCoverVisible?: boolean;
  isProviderVisible?: boolean;
  model: Pick<IModel, 'category' | 'provider'> &
    Partial<Pick<IModel, 'key' | 'capabilities'>>;
  className?: string;
  testId?: string;
}
