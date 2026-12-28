import { SpeechController } from '@api/collections/speech/controllers/speech.controller';
import { SpeechToTextModule } from '@api/services/speech-to-text/speech-to-text.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [SpeechController],
  imports: [SpeechToTextModule],
})
export class SpeechModule {}
