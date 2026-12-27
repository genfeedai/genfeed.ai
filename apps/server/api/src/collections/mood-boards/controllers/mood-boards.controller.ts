import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { UpdateMoodBoardDto } from '@api/collections/mood-boards/dto/update-mood-board.dto';
import { MoodBoardsService } from '@api/collections/mood-boards/services/mood-boards.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { FeatureFlag } from '@api/feature-flag/feature-flag.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import {
  returnNotFound,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { scopedWhere } from '@api/index';
import { ApiKeyScope } from '@genfeedai/contracts';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import { MoodBoardSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@FeatureFlag('library_canvas')
@AssignedBrandsOnly('content')
@Controller('mood-boards')
export class MoodBoardsController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    readonly logger: LoggerService,
    readonly service: MoodBoardsService,
  ) {}

  @TenantReadPolicy('mutating')
  @Get()
  async findByBrand(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query('brand') brandId: string,
  ): Promise<JsonApiSingleResponse> {
    if (!brandId) {
      throw new NotFoundException({
        message: 'Query param `brand` is required',
      });
    }

    const organizationId = user.organizationId;

    const data = await this.service.findOrCreateByBrand(
      brandId,
      organizationId,
    );
    return serializeSingle(request, MoodBoardSerializer, data);
  }

  @Patch(':id')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async update(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() dto: UpdateMoodBoardDto,
  ): Promise<JsonApiSingleResponse> {
    const organizationId = user.organizationId;

    const existing = await this.service.findOneSelect(
      scopedWhere(organizationId, { id }),
      { id: true },
    );

    if (!existing) {
      return returnNotFound(this.constructorName, id);
    }

    const data = await this.service.patch(id, dto);
    return data
      ? serializeSingle(request, MoodBoardSerializer, data)
      : returnNotFound(this.constructorName, id);
  }
}
