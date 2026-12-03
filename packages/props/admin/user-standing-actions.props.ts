import type { IUser } from '@genfeedai/contracts/interfaces';

export interface UserStandingActionsProps {
  user: IUser;
  onUpdated?: (user: IUser) => void;
}
