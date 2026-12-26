import { API_ENDPOINTS } from '@genfeedai/contracts/constants';
import { Preset } from '@genfeedai/models/elements/preset.model';
import { BaseService } from '@services/core/base.service';

export class PresetsService extends BaseService<Preset> {
  constructor(token: string) {
    super(API_ENDPOINTS.PRESETS, token, Preset);
  }

  public static getInstance(token: string): PresetsService {
    return BaseService.getDataServiceInstance(PresetsService, token);
  }
}
