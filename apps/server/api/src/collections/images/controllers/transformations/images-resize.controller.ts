import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ResizeImageBodyDto } from '@api/collections/images/dto/resize-image-body.dto';
import { ImageResizeService } from '@api/collections/images/services/image-resize.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { ApiKeyScope } from '@genfeedai/contracts';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import { IngredientSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Param,
  Post,
  Req,
  UseInterceptors,
} from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import type { Request } from 'express';

@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('images')
@UseInterceptors(CreditsInterceptor)
@OrganizationModule('playground')
export class ImagesResizeController {
  constructor(
    readonly loggerService: LoggerService,
    private readonly imageResizeService: ImageResizeService,
  ) {}

  @Post(':imageId/resize')
  @RequiredScopes(ApiKeyScope.IMAGES_CREATE)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'ImagesTransformationsController.resizeImage',
    summary: 'resizeImage',
  })
  async resizeImage(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('imageId') imageId: string,
    @Body() body: ResizeImageBodyDto,
  ): Promise<JsonApiSingleResponse> {
    const resizedImage = await this.imageResizeService.resizeImage(
      imageId,
      user,
      body,
    );

    return serializeSingle(request, IngredientSerializer, resizedImage);
  }
}
