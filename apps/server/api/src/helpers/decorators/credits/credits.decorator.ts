import type { TextTask } from '@api/services/text-task-model/text-task-model.service';
import type { CreditsConfig } from '@genfeedai/contracts/interfaces';
import { SetMetadata } from '@nestjs/common';

export const CREDITS_KEY = 'credits';
export const CREDITS_DEFER_MODEL_RESOLUTION_KEY =
  'credits.deferModelResolution';

export interface RouteCreditsConfig extends CreditsConfig {
  /** Bill the model saved for this task, resolved by `TextTaskModelGuard`. */
  textTask?: TextTask;
}

export const Credits = (config: RouteCreditsConfig) =>
  SetMetadata(CREDITS_KEY, config);

export const DeferCreditsUntilModelResolution = () =>
  SetMetadata(CREDITS_DEFER_MODEL_RESOLUTION_KEY, true);
