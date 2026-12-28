import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { SeatRetentionService } from '@api/collections/members/services/seat-retention.service';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsISO8601,
  IsString,
} from 'class-validator';

export class RetentionChoiceDto {
  @IsISO8601()
  readonly effectiveAt!: string;
  @IsArray()
  @ArrayMaxSize(1000)
  @ArrayUnique()
  @IsString({ each: true })
  readonly memberIds!: string[];
}

@WithoutBrandLimit('own-account')
@AutoSwagger()
@Controller('members/me/seat-retention')
@UseGuards(RolesGuard)
export class SeatRetentionController {
  constructor(private readonly retention: SeatRetentionService) {}
  @Get()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER)
  read(@CurrentUser() user: AuthenticatedUser) {
    return this.retention.scheduled(user.organizationId, user.userId);
  }
  @Put()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER)
  save(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RetentionChoiceDto,
  ) {
    return this.retention.scheduled(user.organizationId, user.userId, dto);
  }
}
