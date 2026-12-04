import type { IModel } from '@genfeedai/contracts/interfaces';

export interface ModelDetailPanelProps {
  /** Admin only: the operations the system pins to this model. */
  isSystemUseVisible?: boolean;
  model: IModel;
}
