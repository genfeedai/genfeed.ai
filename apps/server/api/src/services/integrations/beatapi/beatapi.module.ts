import { BeatApiService } from '@api/services/integrations/beatapi/beatapi.service';
import { createServiceModule } from '@api/shared/service-module.factory';

export const BeatApiModule = createServiceModule(BeatApiService);
