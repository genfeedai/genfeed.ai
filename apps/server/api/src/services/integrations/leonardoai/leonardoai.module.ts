import { LeonardoAIService } from '@api/services/integrations/leonardoai/services/leonardoai.service';
import { createServiceModule } from '@api/shared/service-module.factory';
import { PollUntilModule } from '@api/shared/services/poll-until/poll-until.module';

export const LeonardoAIModule = createServiceModule(LeonardoAIService, {
  additionalImports: [PollUntilModule],
});
