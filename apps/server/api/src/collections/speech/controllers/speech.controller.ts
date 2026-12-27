/**
 * Speech Controller
 * Handles speech-to-text transcription using Replicate Whisper API
 * Deducts 1 credit per transcription from organization
 */

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { TranscribeAudioDto } from '@api/collections/speech/dto/transcribe-audio.dto';
import { TranscribeUrlDto } from '@api/collections/speech/dto/transcribe-url.dto';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { Credits } from '@api/helpers/decorators/credits/credits.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { UploadValidationPipe } from '@api/helpers/pipes/upload-validation';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { ApiKeyScope, FileInputType } from '@genfeedai/contracts';
import { SpeechTranscriptionSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  Body,
  Controller,
  HttpException,
  HttpStatus,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';

/**
 * SpeechController
 * Handles speech-to-text transcription with credit deduction
 */
@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('speech')
@OrganizationModule('playground')
export class SpeechController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly loggerService: LoggerService,
    private readonly replicateService: ReplicateService,
  ) {}

  @Post('transcribe/audio')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @Credits({ amount: 1, description: 'Speech transcription from audio file' })
  @UseGuards(CreditsGuard)
  @UseInterceptors(
    CreditsInterceptor,
    FileInterceptor('audio', {
      limits: {
        fileSize: 25 * 1024 * 1024, // 25MB max file size (Whisper limit)
      },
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
        maxSizeBytes: 25 * 1024 * 1024,
      }),
    )
    file: Express.Multer.File,
    @Body() transcribeDto: TranscribeAudioDto,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    const language = transcribeDto.language;
    const prompt = transcribeDto.prompt;

    try {
      // Call Replicate Whisper API for file transcription
      const transcription = await this.replicateService.transcribeAudio({
        audio: {
          data: file.buffer,
          filename: file.originalname,
          type: FileInputType.BUFFER,
        },
        language: language || 'auto',
        prompt: prompt || undefined,
      });

      this.loggerService.log(`${url} completed`, {
        creditsUsed: 1,
        duration: transcription.duration,
        language: transcription.language,
        organizationId: user.organizationId,
        textLength: transcription.text.length,
        userId: user.id,
      });

      const result = {
        confidence: transcription.confidence,
        creditsUsed: 1,
        duration: transcription.duration,
        language: transcription.language,
        text: transcription.text,
      };

      return serializeSingle(req, SpeechTranscriptionSerializer, result);
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error as Error);

      throw new HttpException(
        {
          detail:
            (error as Error)?.message || 'Failed to transcribe audio file',
          title: 'Transcription failed',
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('transcribe/url')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @Credits({ amount: 1, description: 'Speech transcription from URL' })
  @UseGuards(CreditsGuard)
  @UseInterceptors(CreditsInterceptor)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async transcribeUrl(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Body() transcribeUrlDto: TranscribeUrlDto,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    const audioUrl = transcribeUrlDto.url;
    const language = transcribeUrlDto.language;
    const prompt = transcribeUrlDto.prompt;

    if (!audioUrl) {
      throw new HttpException(
        {
          detail: 'Valid audio URL is required',
          title: 'Audio URL required',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    try {
      // Call Replicate Whisper API with URL
      const transcription = await this.replicateService.transcribeAudio({
        audio: {
          type: FileInputType.URL,
          url: audioUrl,
        },
        language: language || 'auto',
        prompt: prompt || undefined,
      });

      this.loggerService.log(`${url} completed`, {
        creditsUsed: 1,
        duration: transcription.duration,
        language: transcription.language,
        organizationId: user.organizationId,
        textLength: transcription.text.length,
        userId: user.id,
      });

      const result = {
        confidence: transcription.confidence,
        creditsUsed: 1,
        duration: transcription.duration,
        language: transcription.language,
        text: transcription.text,
      };

      return serializeSingle(req, SpeechTranscriptionSerializer, result);
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error as Error);

      throw new HttpException(
        {
          detail:
            (error as Error)?.message || 'Failed to transcribe audio from URL',
          title: 'Transcription failed',
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
