import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { ByokService } from '@api/services/byok/byok.service';
import { OpenAiOAuthVerifyDto } from '@api/services/integrations/openai-llm/dto/openai-oauth-verify.dto';
import { OpenAiOAuthService } from '@api/services/integrations/openai-llm/services/openai-oauth.service';
import { ApiKeyScope, ByokProvider, MemberRole } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  HttpCode,
  HttpException,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';

@WithoutBrandLimit('organization-directory')
@AutoSwagger()
@Controller('services/openai')
@UseGuards(RolesGuard)
export class OpenAiOAuthController {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly loggerService: LoggerService,
    private readonly openAiOAuthService: OpenAiOAuthService,
    private readonly byokService: ByokService,
  ) {}

  /**
   * Initiate the OpenAI Codex OAuth flow.
   * Returns an authorization URL to redirect the user to.
   */
  @Post('connect')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  @RequiredScopes(ApiKeyScope.ADMIN)
  async connect(@CurrentUser() user: User) {
    try {
      await this.byokService.assertByokEntitled(user.organizationId);

      const url = this.openAiOAuthService.generateAuthUrl(
        user.organizationId,
        user.userId ?? user.id,
      );

      return { data: { url } };
    } catch (error: unknown) {
      this.loggerService.error(`${this.constructorName}.connect failed`, error);
      throw error;
    }
  }

  /**
   * Complete the OpenAI Codex OAuth flow.
   * Exchanges the authorization code for tokens and stores them encrypted.
   */
  @Post('verify')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.OK)
  async verify(@CurrentUser() user: User, @Body() body: OpenAiOAuthVerifyDto) {
    try {
      const { code, state } = body;

      if (!code || !state) {
        throw new HttpException(
          { detail: 'Missing code or state', title: 'Invalid payload' },
          HttpStatus.BAD_REQUEST,
        );
      }

      const { tokens, organizationId, accountId } =
        await this.openAiOAuthService.exchangeCodeForTokens(code, state);

      // Verify the org matches the authenticated user
      if (organizationId !== user.organizationId) {
        throw new HttpException(
          {
            detail: 'Organization mismatch',
            title: 'Authorization error',
          },
          HttpStatus.FORBIDDEN,
        );
      }

      const byokEntry = this.openAiOAuthService.buildByokEntry(
        tokens,
        accountId,
      );

      // Save directly using the pre-encrypted entry
      await this.byokService.saveOAuthKey(
        organizationId,
        ByokProvider.OPENAI,
        byokEntry,
      );

      return {
        data: {
          accountId,
          authMode: 'oauth',
          isConnected: true,
          provider: 'openai',
        },
      };
    } catch (error: unknown) {
      this.loggerService.error(`${this.constructorName}.verify failed`, error);
      throw error;
    }
  }
}
