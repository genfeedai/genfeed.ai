import type { IDesktopEditingToolsReadiness } from '@genfeedai/contracts/desktop';

export interface EditingToolsCheckState {
  /** `undefined` until the first look ends; `null` when the look failed. */
  readiness: IDesktopEditingToolsReadiness | null | undefined;
  isChecking: boolean;
}
