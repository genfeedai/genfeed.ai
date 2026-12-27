import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ClaimPublicYoutubeClipperDto } from '@api/collections/clipper-projects/dto/claim-public-youtube-clipper.dto';
import { PublicYoutubeClipperClaimService } from '@api/collections/clipper-projects/services/public-youtube-clipper-claim.service';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import { ClipperProjectSerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@AutoSwagger()
@ApiTags('clipper-projects')
@ApiBearerAuth()
@AssignedBrandsOnly('content')
@Controller('clipper-projects/public-tool')
@UseGuards(RolesGuard)
export class ClipperProjectPublicToolController {
  constructor(
    private readonly claimService: PublicYoutubeClipperClaimService,
  ) {}

  @Post('claim')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @ApiOperation({
    description:
      'Atomically attach an expiring public YouTube clip session to the authenticated tenant.',
    summary: 'Claim public YouTube clip project',
  })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async claim(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() dto: ClaimPublicYoutubeClipperDto,
  ): Promise<JsonApiSingleResponse> {
    const project = await this.claimService.claim({
      brandId: dto.brandId,
      previewToken: dto.previewToken,
      user,
    });
    return serializeSingle(request, ClipperProjectSerializer, project);
  }
}
