import { FliqService } from '@api/services/integrations/fliq/fliq.service';
import { createServiceModule } from '@api/shared/service-module.factory';
import { PollUntilModule } from '@api/shared/services/poll-until/poll-until.module';

export const FliqModule = createServiceModule(FliqService, {
  additionalImports: [PollUntilModule],
});
