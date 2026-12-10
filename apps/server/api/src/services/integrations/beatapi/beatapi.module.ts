import { BeatApiService } from '@api/services/integrations/beatapi/beatapi.service';
import { createServiceModule } from '@api/shared/service-module.factory';
import { PollUntilModule } from '@api/shared/services/poll-until/poll-until.module';

export const BeatApiModule = createServiceModule(BeatApiService, {
  additionalImports: [PollUntilModule],
});
