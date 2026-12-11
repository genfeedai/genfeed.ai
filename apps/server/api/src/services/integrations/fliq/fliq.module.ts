import { FliqService } from '@api/services/integrations/fliq/fliq.service';
import { createServiceModule } from '@api/shared/service-module.factory';

export const FliqModule = createServiceModule(FliqService);
