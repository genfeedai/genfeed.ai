import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CloneVoiceDto } from '@api/collections/voices/dto/clone-voice.dto';
import { GenerateVoiceDto } from '@api/collections/voices/dto/generate-voice.dto';
import { VoiceCloneService } from '@api/collections/voices/services/voice-clone.service';
import { VoiceGenerationService } from '@api/collections/voices/services/voice-generation.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import {
  Credits,
  DeferCreditsUntilModelResolution,
} from '@api/helpers/decorators/credits/credits.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { UploadValidationPipe } from '@api/helpers/pipes/upload-validation';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { MediaTaskModelService } from '@api/services/router/media-task-model.service';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import {
  ActivitySource,
  ApiKeyScope,
  VoiceProvider,
} from '@genfeedai/contracts';
import { voiceSpeechModelKeysFor } from '@genfeedai/contracts/constants';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import {
  SpeechGenerationQuoteSerializer,
  VoiceCloneSerializer,
  VoiceSerializer,
} from '@genfeedai/serializers';
import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiOperation } from '@nestjs/swagger';
import type { Request } from 'express';

@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('voices')
@OrganizationModule('playground')
export class VoicesOperationsController {
  constructor(
    private readonly voiceCloneService: VoiceCloneService,
    private readonly voiceGenerationService: VoiceGenerationService,
    private readonly mediaTaskModel: MediaTaskModelService,
  ) {}

  @Post('generate')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({
    operationId: 'VoicesController.generate',
    summary: 'generate',
  })
  @UseGuards(CreditsGuard)
  @UseInterceptors(CreditsInterceptor)
  @Credits({
    description: 'Voice generation (TTS)',
    source: ActivitySource.VOICE_GENERATION,
  })
  @DeferCreditsUntilModelResolution()
  @RateLimit({ limit: 30, windowMs: 60 * 1000 })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async generate(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() dto: GenerateVoiceDto,
  ): Promise<JsonApiSingleResponse> {
    const voice = await this.voiceGenerationService.generate(
      user,
      await this.withPersonalModel(user, dto),
    );
    return serializeSingle(request, VoiceSerializer, voice);
  }

  /**
   * The credits `POST /voices/generate` would charge for the same body.
   * Read-only: nothing is held or synthesized. Speech on the workspace's own
   * provider key quotes 0 platform credits.
   */
  @Post('generate/quote')
  @HttpCode(HttpStatus.OK)
  @ApiKeyReadAccess()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({
    operationId: 'VoicesController.quoteSpeech',
    summary: 'quoteSpeech',
  })
  @RateLimit({ limit: 60, scope: 'organization', windowMs: 60_000 })
  @LogMethod({ logEnd: false, logError: true, logStart: false })
  async quoteSpeech(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() dto: GenerateVoiceDto,
  ): Promise<JsonApiSingleResponse> {
    const quote = await this.voiceGenerationService.estimateSpeech(
      user,
      await this.withPersonalModel(user, dto),
    );
    return serializeSingle(request, SpeechGenerationQuoteSerializer, {
      id: randomUUID(),
      ...quote,
    });
  }

  @Post('clone')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({
    operationId: 'VoicesController.cloneVoice',
    summary: 'cloneVoice',
  })
  @UseGuards(CreditsGuard)
  @UseInterceptors(
    CreditsInterceptor,
    FileInterceptor('file', { limits: { fileSize: 25 * 1024 * 1024 } }),
  )
  @DeferCreditsUntilModelResolution()
  @Credits({
    description: 'Voice cloning',
    source: ActivitySource.VOICE_GENERATION,
  })
  @RateLimit({ limit: 10, windowMs: 60 * 1000 })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async cloneVoice(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() dto: CloneVoiceDto,
    @UploadedFile(
      new UploadValidationPipe({
        allowedExtensions: ['mp3', 'wav', 'aac', 'flac', 'ogg', 'webm'],
        allowedMimeTypes: [
          'audio/mpeg',
          'audio/mp3',
          'audio/wav',
          'audio/aac',
          'audio/flac',
          'audio/ogg',
          'audio/webm',
        ],
        maxSizeBytes: 25 * 1024 * 1024,
        required: false,
      }),
    )
    file?: Express.Multer.File,
  ): Promise<JsonApiSingleResponse> {
    const voice = await this.voiceCloneService.clone(user, dto, file, request);
    return serializeSingle(request, VoiceCloneSerializer, voice);
  }

  /** Generation and its quote resolve the same model for the same body. */
  private withPersonalModel(
    user: User,
    dto: GenerateVoiceDto,
  ): Promise<GenerateVoiceDto> {
    return this.mediaTaskModel.withPersonalDefault(
      'voice',
      user,
      dto,
      voiceSpeechModelKeysFor(dto.voiceProvider ?? VoiceProvider.ELEVENLABS),
    );
  }
}
