import { ByokModule } from '@api/services/byok/byok.module';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
/**
 * Models Module
 * AI model configurations: model selections, parameters, version management,
 * and model performance tracking.
 */

import { ModelsController } from '@api/collections/models/controllers/models.controller';
import { RetiredModelsController } from '@api/collections/models/controllers/retired-models.controller';
import { DefaultModelFieldsService } from '@api/collections/models/services/default-model-fields.service';
import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import { ModelProviderOffersService } from '@api/collections/models/services/model-provider-offers.service';
import { ModelRegistrationService } from '@api/collections/models/services/model-registration.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import { PersonalDefaultModelService } from '@api/collections/models/services/personal-default-model.service';
import { OrganizationSettingsModule } from '@api/collections/organization-settings/organization-settings.module';
import { CrunCoreModule } from '@api/services/integrations/crun/crun-core.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [RetiredModelsController, ModelsController],
  exports: [
    DefaultModelFieldsService,
    ModelProviderOffersService,
    ModelsService,
    ModelRegistrationService,
    ModelCreditQuoteService,
    PersonalDefaultModelService,
  ],
  imports: [
    FilesClientModule,
    OrganizationSettingsModule,
    CrunCoreModule,
    ByokModule,
  ],
  providers: [
    DefaultModelFieldsService,
    ModelProviderOffersService,
    ModelsService,
    ModelRegistrationService,
    ModelCreditQuoteService,
    PersonalDefaultModelService,
  ],
})
export class ModelsModule {}
