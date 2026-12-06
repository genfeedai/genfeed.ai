import { VoyagerService } from '@api/services/integrations/voyager/voyager.service';
import { createServiceModule } from '@api/shared/service-module.factory';
import { PollUntilModule } from '@api/shared/services/poll-until/poll-until.module';

export const VoyagerModule = createServiceModule(VoyagerService, {
  additionalImports: [PollUntilModule],
});
