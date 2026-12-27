import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { OptionalAuth } from '@api/helpers/decorators/optional-auth.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { API_KEY_MCP_ACTION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import {
  DownloadSkillDto,
  RollbackInstalledSkillDto,
} from '@api/skills-pro/dto/download-skill.dto';
import { VerifyReceiptDto } from '@api/skills-pro/dto/verify-receipt.dto';
import { SkillDownloadService } from '@api/skills-pro/services/skill-download.service';
import { ApiKeyScope } from '@genfeedai/contracts';
import {
  SkillSerializer,
  SkillsProInstallationSerializer,
} from '@genfeedai/serializers';
import {
  Body,
  Controller,
  HttpException,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import type { Request } from 'express';

@AutoSwagger('Skills Pro')
@Controller('skills-pro')
export class SkillDownloadController {
  constructor(private readonly skillDownloadService: SkillDownloadService) {}

  @OptionalAuth()
  @Post('verify')
  @ApiKeyReadAccess()
  @ApiOperation({
    summary:
      'Verify a skill receipt secret and return entitled skills without an app session',
  })
  verifyReceipt(
    @CurrentUser() user: User | undefined,
    @Body() dto: VerifyReceiptDto,
  ) {
    const organizationId = this.readOrganizationId(user);
    if (!organizationId) {
      return this.skillDownloadService.verifyReceiptBearer(dto.receiptId);
    }

    return this.skillDownloadService.verifyReceipt(
      organizationId,
      dto.receiptId,
    );
  }

  @OptionalAuth()
  @Post('download')
  @ApiKeyReadAccess()
  @ApiOperation({
    summary:
      'Get a presigned download URL for a purchased skill using the receipt secret',
  })
  downloadSkill(
    @CurrentUser() user: User | undefined,
    @Body() dto: DownloadSkillDto,
  ) {
    const organizationId = this.readOrganizationId(user);
    if (!organizationId) {
      return this.skillDownloadService.getDownloadUrlBearer(
        dto.receiptId,
        dto.skillSlug,
      );
    }

    return this.skillDownloadService.getDownloadUrl(
      organizationId,
      dto.receiptId,
      dto.skillSlug,
    );
  }

  @AssignedBrandsOnly('content')
  @Post('install')
  @RequiredScopes(...API_KEY_MCP_ACTION_SCOPES)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Verify and install a purchased skill into this organization',
  })
  async installSkill(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() dto: DownloadSkillDto,
  ) {
    const installed = await this.skillDownloadService.installSkill(
      this.requireOrganizationId(user),
      dto.receiptId,
      dto.skillSlug,
    );

    return serializeSingle(request, SkillsProInstallationSerializer, installed);
  }

  @AssignedBrandsOnly('content')
  @Post('rollback')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Restore an installed Skills Pro skill to an earlier version',
  })
  async rollbackSkill(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() dto: RollbackInstalledSkillDto,
  ) {
    const userId = user.userId;
    if (!userId) {
      throw new HttpException(
        { detail: 'User context is required', title: 'Forbidden' },
        HttpStatus.FORBIDDEN,
      );
    }
    const restored = await this.skillDownloadService.rollbackInstalledSkill(
      this.requireOrganizationId(user),
      userId,
      dto.skillSlug,
      dto.versionId,
    );
    return serializeSingle(request, SkillSerializer, restored);
  }

  private readOrganizationId(user: User | undefined): string | undefined {
    const organizationId = user?.organizationId?.toString().trim();
    return organizationId || undefined;
  }

  private requireOrganizationId(user: User): string {
    const organizationId = user.organizationId?.toString();

    if (!organizationId) {
      throw new HttpException(
        {
          detail: 'Organization context is required',
          title: 'Forbidden',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    return organizationId;
  }
}
