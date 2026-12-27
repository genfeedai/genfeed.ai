import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreateMusicDto } from '@api/collections/musics/dto/create-music.dto';
import { MusicGenerationService } from '@api/collections/musics/services/music-generation.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import {
  Credits,
  DeferCreditsUntilModelResolution,
} from '@api/helpers/decorators/credits/credits.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import {
  ModelsGuard,
  ValidateModel,
} from '@api/helpers/guards/models/models.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { API_KEY_MEDIA_WRITE_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { MediaTaskModelService } from '@api/services/router/media-task-model.service';
import { ActivitySource, ModelCategory } from '@genfeedai/contracts';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('musics')
@UseGuards(RolesGuard)
@OrganizationModule('playground')
export class MusicsOperationsController {
  constructor(
    readonly loggerService: LoggerService,
    private readonly musicGenerationService: MusicGenerationService,
    private readonly mediaTaskModel: MediaTaskModelService,
  ) {}

  @Post()
  @RequiredScopes(...API_KEY_MEDIA_WRITE_SCOPES)
  @UseGuards(CreditsGuard, ModelsGuard)
  @UseInterceptors(CreditsInterceptor)
  @Credits({
    description: 'Music generation',
    settlement: 'completion',
    source: ActivitySource.MUSIC_GENERATION,
  })
  @DeferCreditsUntilModelResolution()
  @ValidateModel({ category: ModelCategory.MUSIC })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async create(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() createMusicDto: CreateMusicDto,
  ): Promise<JsonApiSingleResponse> {
    return this.musicGenerationService.generateMusic(
      user,
      await this.mediaTaskModel.withPersonalDefault(
        'music',
        user,
        createMusicDto,
      ),
      request,
    );
  }
}
