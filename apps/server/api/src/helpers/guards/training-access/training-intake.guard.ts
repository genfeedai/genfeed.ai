import { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { MODEL_TRAINING_FEATURE_FLAG } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import {
  type CanActivate,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

/**
 * Refuses to start a training while new trainings are paused (#14049), before
 * any credits are held. It applies to every caller, API keys and superadmins
 * included, and it fails closed while the platform flags cannot be read.
 * Trainings already running still finish: their completion path is untouched.
 */
@Injectable()
export class TrainingIntakeGuard implements CanActivate {
  constructor(
    private readonly loggerService: LoggerService,
    private readonly platformSettingsService: PlatformSettingsService,
  ) {}

  async canActivate(): Promise<boolean> {
    const { isResolved, settings } =
      await this.platformSettingsService.getFeatureSettingsState();
    if (isResolved && settings.flags[MODEL_TRAINING_FEATURE_FLAG] === true) {
      return true;
    }

    this.loggerService.warn('TrainingIntakeGuard: new trainings are paused', {
      isResolved,
    });
    throw new ForbiddenException({
      code: 'TRAINING_PAUSED',
      detail:
        'New trainings are paused while we fix trained models. Your models are kept, and trainings already running will finish.',
      title: 'New trainings are paused',
    });
  }
}
