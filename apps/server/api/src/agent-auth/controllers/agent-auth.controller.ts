import {
  AgentSignupClaimDto,
  CompleteAgentAuthClaimDto,
  ExchangeAgentAuthClaimDto,
  InspectAgentAuthClaimDto,
  RegisterAgentAuthDto,
  RevokeAgentAuthCredentialDto,
} from '@api/agent-auth/dto/agent-auth.dto';
import { AgentAuthService } from '@api/agent-auth/services/agent-auth.service';
import { AgentSignupService } from '@api/agent-auth/services/agent-signup.service';
import { AgentSignupClaimService } from '@api/agent-auth/services/agent-signup-claim.service';
import { AgentSignupPaymentService } from '@api/agent-auth/services/agent-signup-payment.service';
import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import {
  AnyMemberWrite,
  ApiKeyRoleGrant,
  RolesDecorator,
} from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { UnclaimedAgentAccess } from '@api/helpers/guards/api-key/unclaimed-agent-access.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { OAuthExceptionFilter } from '@api/oauth/filters/oauth-exception.filter';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import { Public } from '@libs/decorators/public.decorator';
import {
  Body,
  Controller,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';

@ApiTags('Agent Auth')
@Controller('agent/auth')
@UseFilters(OAuthExceptionFilter)
export class AgentAuthController {
  constructor(
    private readonly agentAuthService: AgentAuthService,
    private readonly agentSignupService: AgentSignupService,
    private readonly agentSignupClaimService: AgentSignupClaimService,
    private readonly agentSignupPaymentService: AgentSignupPaymentService,
  ) {}

  @Post()
  @Public()
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @RateLimit({ limit: 5, scope: 'ip', windowMs: 60_000 })
  @ApiOperation({ summary: 'Begin Auth.md registration' })
  @ApiResponse({ status: HttpStatus.CREATED })
  register(@Body() dto: RegisterAgentAuthDto, @Req() request: Request) {
    return dto.type === 'anonymous'
      ? this.agentSignupService.register(dto, request.ip)
      : this.agentAuthService.register(dto);
  }

  @WithoutBrandLimit('own-account')
  @Post('payment')
  @UnclaimedAgentAccess()
  @UseGuards(RolesGuard)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  @ApiKeyRoleGrant(ApiKeyScope.CREDITS_READ)
  @RequiredScopes(ApiKeyScope.CREDITS_READ)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @RateLimit({ limit: 12, scope: 'ip', windowMs: 60_000 })
  @ApiOperation({
    summary: 'Get the payment link of an agent workspace, or its payment state',
  })
  payment(@CurrentUser() user: AuthenticatedUser) {
    return this.agentSignupPaymentService.getPayment(user);
  }

  @Post('claim')
  @Public()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @RateLimit({ limit: 12, scope: 'ip', windowMs: 60_000 })
  @ApiOperation({ summary: 'Exchange a completed Auth.md claim for a key' })
  exchange(@Body() dto: ExchangeAgentAuthClaimDto) {
    return this.agentAuthService.exchangeClaim(dto);
  }

  @AnyMemberWrite()
  @Post('claim/inspect')
  @Public()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @RateLimit({ limit: 12, scope: 'ip', windowMs: 60_000 })
  @ApiOperation({ summary: 'Inspect the scopes bound to an Auth.md claim' })
  inspect(@Body() dto: InspectAgentAuthClaimDto) {
    return this.agentAuthService.inspectClaim(dto);
  }

  @WithoutBrandLimit('own-account')
  @Post('claim/complete')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiBearerAuth()
  @UseGuards(BetterAuthGuard)
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @RateLimit({ limit: 8, scope: 'ip', windowMs: 60_000 })
  @ApiOperation({ summary: 'Confirm an Auth.md claim as the signed-in user' })
  complete(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CompleteAgentAuthClaimDto,
  ) {
    return this.agentAuthService.completeClaim(user, dto);
  }

  @AnyMemberWrite()
  @Post('signup/claim/inspect')
  @Public()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @RateLimit({ limit: 12, scope: 'ip', windowMs: 60_000 })
  @ApiOperation({
    summary: 'Show the paid agent workspace a checkout session belongs to',
  })
  inspectSignup(@Body() dto: AgentSignupClaimDto) {
    return this.agentSignupClaimService.inspect(dto);
  }

  @AnyMemberWrite()
  @Post('signup/claim/email')
  @Public()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @RateLimit({ limit: 12, scope: 'ip', windowMs: 60_000 })
  @ApiOperation({
    summary: 'Send the payer a sign-in link for their agent workspace',
  })
  sendSignupLink(@Body() dto: AgentSignupClaimDto) {
    return this.agentSignupClaimService.sendLink(dto);
  }

  @WithoutBrandLimit('own-account')
  @AnyMemberWrite()
  @Post('signup/claim/complete')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiBearerAuth()
  @UseGuards(BetterAuthGuard)
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @RateLimit({ limit: 8, scope: 'ip', windowMs: 60_000 })
  @ApiOperation({
    summary: 'Take over a paid agent workspace as the signed-in payer',
  })
  completeSignup(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AgentSignupClaimDto,
  ) {
    return this.agentSignupClaimService.complete(user, dto);
  }

  @Post('revoke')
  @Public()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @RateLimit({ limit: 10, scope: 'ip', windowMs: 60_000 })
  @ApiOperation({ summary: 'Revoke an Auth.md-issued key by possession' })
  revoke(@Body() dto: RevokeAgentAuthCredentialDto) {
    return this.agentAuthService.revokeCredential(dto);
  }
}
