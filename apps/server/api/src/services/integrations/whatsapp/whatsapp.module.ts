import { BrandsModule } from '@api/collections/brands/brands.module';
import { CredentialsCoreModule } from '@api/collections/credentials/credentials-core.module';
import { WhatsappController } from '@api/services/integrations/whatsapp/controllers/whatsapp.controller';
import { WhatsappApiModule } from '@api/services/integrations/whatsapp/whatsapp-api.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [WhatsappController],
  exports: [WhatsappApiModule],
  imports: [WhatsappApiModule, BrandsModule, CredentialsCoreModule],
})
export class WhatsappModule {}
