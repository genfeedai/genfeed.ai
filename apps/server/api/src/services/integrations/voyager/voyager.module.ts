import { VoyagerService } from '@api/services/integrations/voyager/voyager.service';
import { createServiceModule } from '@api/shared/service-module.factory';

export const VoyagerModule = createServiceModule(VoyagerService);
