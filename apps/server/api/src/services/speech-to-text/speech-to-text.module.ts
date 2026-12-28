import { CreditsModule } from '@api/collections/credits/credits.module';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { ReplicateModule } from '@api/services/integrations/replicate/replicate.module';
import { SpeechToTextService } from '@api/services/speech-to-text/speech-to-text.service';
import { Module } from '@nestjs/common';

@Module({
  exports: [SpeechToTextService],
  imports: [CreditsModule, FilesClientModule, ReplicateModule],
  providers: [SpeechToTextService],
})
export class SpeechToTextModule {}
