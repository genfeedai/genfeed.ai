import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { CreateTurboContentDto } from '@api/services/turbo-content/dto/create-turbo-content.dto';
import { TurboContentService } from '@api/services/turbo-content/turbo-content.service';
import { Body, Controller, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

@ApiTags('Turbo content')
@AssignedBrandsOnly('content')
@Controller('brands/:brandId/content/turbo')
@OrganizationModule('turbo')
export class TurboContentController {
  constructor(private readonly turboContentService: TurboContentService) {}

  @Post()
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @ApiOperation({ summary: 'Generate content through a run workflow' })
  async createTurboRun(
    @Param('brandId') brandId: string,
    @Body() dto: CreateTurboContentDto,
    @CurrentUser() user: User,
  ) {
    const organization = user.organizationId;
    const userId = user.userId ?? user.id;

    return this.turboContentService.queueTurboRun(
      {
        brandId,
        count: dto.count,
        organizationId: organization,
        params: dto.params,
        skillSlug: dto.skillSlug,
      },
      userId,
    );
  }
}
