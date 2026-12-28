/**
 * Speech Controller
 * Speech-to-text for an uploaded file or a public link, charged by length.
 */

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { TranscribeAudioDto } from '@api/collections/speech/dto/transcribe-audio.dto';
import { TranscribeUrlDto } from '@api/collections/speech/dto/transcribe-url.dto';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { UploadValidationPipe } from '@api/helpers/pipes/upload-validation';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import {
  type ChargedSpeechTranscript,
  SpeechToTextService,
} from '@api/services/speech-to-text/speech-to-text.service';
import { ApiKeyScope } from '@genfeedai/contracts';
import { SPEECH_TO_TEXT_MAX_BYTES } from '@genfeedai/contracts/constants';
import { SpeechTranscriptionSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  HttpException,
  HttpStatus,
  Post,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';

@AutoSwagger()
@Controller('speech')
@OrganizationModule('playground')
export class SpeechController {
  constructor(
    private readonly loggerService: LoggerService,
    private readonly speechToText: SpeechToTextService,
  ) {}

  @Post('transcribe/audio')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @UseInterceptors(
    FileInterceptor('audio', {
      limits: { fileSize: SPEECH_TO_TEXT_MAX_BYTES },
    }),
  )
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async transcribeAudio(
    @Req() req: Request,
    @CurrentUser() user: User,
    @UploadedFile(
      new UploadValidationPipe({
        allowedExtensions: [
          'mp3',
          'wav',
          'aac',
          'flac',
          'ogg',
          'webm',
          'm4a',
          'mp4',
        ],
        allowedMimeTypes: [
          'audio/mpeg',
          'audio/mp3',
          'audio/wav',
          'audio/aac',
          'audio/flac',
          'audio/ogg',
          'audio/webm',
          // Safari records MP4/AAC, never WebM.
          'audio/mp4',
          'audio/x-m4a',
        ],
        maxSizeBytes: SPEECH_TO_TEXT_MAX_BYTES,
      }),
    )
    file: Express.Multer.File,
    @Body() { language, prompt }: TranscribeAudioDto,
  ) {
    return this.respond(req, () =>
      this.speechToText.transcribe(
        { data: file.buffer, filename: file.originalname },
        {
          description: 'Speech transcription from audio file',
          language,
          organizationId: user.organizationId,
          prompt,
          userId: user.userId,
        },
      ),
    );
  }

  @Post('transcribe/url')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async transcribeUrl(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Body() { language, prompt, url }: TranscribeUrlDto,
  ) {
    return this.respond(req, () =>
      this.speechToText.transcribeUrl(url, {
        description: 'Speech transcription from URL',
        language,
        organizationId: user.organizationId,
        prompt,
        userId: user.userId,
      }),
    );
  }

  /** A refusal keeps its own status and message; a provider failure is a 500. */
  private async respond(
    req: Request,
    transcribe: () => Promise<ChargedSpeechTranscript>,
  ) {
    try {
      return serializeSingle(
        req,
        SpeechTranscriptionSerializer,
        await transcribe(),
      );
    } catch (error: unknown) {
      if (error instanceof HttpException) throw error;
      this.loggerService.error('Speech transcription failed', error);
      throw new HttpException(
        {
          detail: 'Transcription failed. Nothing was charged. Try again.',
          title: 'Transcription failed',
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
