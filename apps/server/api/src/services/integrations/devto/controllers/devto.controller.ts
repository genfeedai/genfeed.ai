import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import {
  returnBadRequest,
  returnNotFound,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import {
  classifyApiKeyConnectError,
  createApiKeyConnectException,
} from '@api/services/integrations/_shared/api-key-connect-error.util';
import { ConnectDevtoDto } from '@api/services/integrations/devto/dto/connect-devto.dto';
import { UpdateDevtoArticleDto } from '@api/services/integrations/devto/dto/update-devto-article.dto';
import { DevtoService } from '@api/services/integrations/devto/services/devto.service';
import { readDevtoAiDisclosureLevel } from '@api/services/integrations/publishers/devto-html-to-markdown.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  ApiKeyConnectErrorCode,
  ApiKeyScope,
  CredentialPlatform,
} from '@genfeedai/contracts';
import { CredentialSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { Body, Controller, Param, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';

const WHOLE_NUMBER_PATTERN = /^\d+$/;

@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('services/devto')
export class DevtoController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly devtoService: DevtoService,
    private readonly brandsService: BrandsService,
    private readonly credentialsService: CredentialsService,
    private readonly loggerService: LoggerService,
  ) {}

  /**
   * Connect dev.to by verifying the API key and storing the credential.
   * dev.to is API-key based (no OAuth): the key is validated by fetching the
   * authenticated user, whose handle/id are persisted alongside the credential.
   * POST /services/devto/connect
   */
  @Post('connect')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async connect(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() body: ConnectDevtoDto,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(url, { brandId: body.brandId });

    if (typeof body.apiKey !== 'string' || !body.apiKey || !body.brandId) {
      return returnBadRequest({
        detail: 'API key and brand ID are required',
        title: 'Invalid payload',
      });
    }

    const brand = await this.brandsService.findOne({
      id: body.brandId,
      organizationId: user.organizationId,
    });

    if (!brand) {
      return returnBadRequest({
        detail: 'You do not have access to this brand',
        title: 'Invalid payload',
      });
    }

    const apiKey = body.apiKey.trim();
    let devtoUser: Awaited<ReturnType<DevtoService['getCurrentUser']>>;
    try {
      // Verify the API key by fetching the authenticated dev.to user
      devtoUser = await this.devtoService.getCurrentUser(apiKey);
    } catch (error: unknown) {
      // dev.to has one fixed API host, so the only reason the user can fix
      // in the form is a refused key.
      const code =
        classifyApiKeyConnectError(error) ===
        ApiKeyConnectErrorCode.KEY_REJECTED
          ? ApiKeyConnectErrorCode.KEY_REJECTED
          : ApiKeyConnectErrorCode.UNKNOWN;
      this.loggerService.warn(`${url} refused`, { code });
      throw createApiKeyConnectException(code);
    }

    if (!devtoUser?.id) {
      throw createApiKeyConnectException(ApiKeyConnectErrorCode.KEY_REJECTED);
    }

    const pending = await this.credentialsService.createPendingForBrand(
      brand,
      user.userId ?? user.id,
      CredentialPlatform.DEV_TO,
      { accessToken: apiKey },
    );

    // Identity reconciliation decides reconnect vs. additional account, so a
    // brand can hold more than one dev.to author.
    const credential = await this.credentialsService.updateExternalProfile(
      pending.id,
      brand.organizationId,
      {
        handle: devtoUser.username,
        id: String(devtoUser.id),
        name: devtoUser.name,
      },
    );

    this.loggerService.log(`${url} connected`, {
      devtoUserId: devtoUser.id,
      username: devtoUser.username,
    });

    return serializeSingle(request, CredentialSerializer, credential);
  }

  /**
   * Change an article that is already on dev.to. The article is published
   * through a connected credential, and the same credential updates it. Only
   * the fields in the body change.
   * PUT /services/devto/articles/:articleId
   */
  @Put('articles/:articleId')
  @AssignedBrandsOnly()
  @RequiredScopes(ApiKeyScope.ADMIN)
  async updateArticle(
    @CurrentUser() user: User,
    @Param('articleId') articleId: string,
    @Body() body: UpdateDevtoArticleDto,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    if (!WHOLE_NUMBER_PATTERN.test(articleId)) {
      return returnBadRequest({
        detail: 'The dev.to article id is a whole number',
        title: 'Invalid article id',
      });
    }
    if (typeof body.credentialId !== 'string' || !body.credentialId) {
      return returnBadRequest({
        detail: 'A dev.to credential ID is required',
        title: 'Invalid payload',
      });
    }

    const title = body.title?.trim();
    const bodyMarkdown = body.bodyMarkdown?.trim();
    const disclosure = readDevtoAiDisclosureLevel(body.aiDisclosureLevel);
    if ('error' in disclosure) {
      return returnBadRequest({
        detail: disclosure.error,
        title: 'Invalid payload',
      });
    }
    if (!title && !bodyMarkdown && !disclosure.level) {
      return returnBadRequest({
        detail: 'Send a title, a body or an AI disclosure level to change',
        title: 'Invalid payload',
      });
    }

    const credential = await this.credentialsService.findOne(
      scopedWhere(user.organizationId, {
        id: body.credentialId,
        platform: CredentialPlatform.DEV_TO,
      }),
    );
    if (!credential?.accessToken) {
      return returnNotFound('Dev.to credential', body.credentialId);
    }

    this.loggerService.log(url, { articleId });
    const article = await this.devtoService.updateArticle(
      EncryptionUtil.decrypt(credential.accessToken),
      Number(articleId),
      { aiDisclosureLevel: disclosure.level, bodyMarkdown, title },
    );
    return { data: { id: article.id, url: article.url } };
  }
}
