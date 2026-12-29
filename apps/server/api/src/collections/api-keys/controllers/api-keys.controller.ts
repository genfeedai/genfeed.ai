import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ApiKeysQueryDto } from '@api/collections/api-keys/dto/api-keys-query.dto';
import { CreateApiKeyDto } from '@api/collections/api-keys/dto/create-api-key.dto';
import { UpdateApiKeyDto } from '@api/collections/api-keys/dto/update-api-key.dto';
import { ValidateApiKeyDto } from '@api/collections/api-keys/dto/validate-api-key.dto';
import { VerifyMcpConnectionDto } from '@api/collections/api-keys/dto/verify-mcp-connection.dto';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { McpConnectionVerificationService } from '@api/collections/api-keys/services/mcp-connection-verification.service';
import {
  assertKeyWithinCaller,
  type RequestedApiKeyReach,
  scopesWithinCaller,
  updatedKeyReach,
} from '@api/collections/api-keys/utils/api-key-escalation.util';
import {
  existingAgentSignupMetadata,
  existingConnectGenfeedMetadata,
  existingMcpOAuthMetadata,
  existingOperatorMetadata,
  withoutReservedMetadata,
} from '@api/collections/api-keys/utils/api-key-metadata.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import {
  ActionOrigin,
  API_KEY_ACTION_ORIGIN_METADATA_KEY,
  API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY,
  ApiKeyCategory,
  ApiKeyScope,
} from '@genfeedai/contracts';
import {
  apiKeyAllowedBrandsMetadata,
  MAX_ACTIVE_API_KEYS_PER_USER,
  readApiKeyAllowedBrandIds,
} from '@genfeedai/contracts/constants';
import { ApiKeyFullSerializer, ApiKeySerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpException,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';

@WithoutBrandLimit('own-account')
@ApiTags('API Keys')
@Controller('api-keys')
@ApiBearerAuth()
@AutoSwagger()
export class ApiKeysController {
  constructor(
    private readonly apiKeysService: ApiKeysService,
    private readonly mcpConnectionVerificationService: McpConnectionVerificationService,
  ) {}

  private toApiKeyCategory(category: string): ApiKeyCategory {
    const normalized = category.toLowerCase().replaceAll('_', '');
    const match = Object.values(ApiKeyCategory).find(
      (value) => value.replaceAll('_', '') === normalized,
    );

    return match ?? ApiKeyCategory.GENFEEDAI;
  }

  /** Session-authenticated callers are not constrained here. */
  private async assertNoKeyPrivilegeEscalation(
    user: User,
    requested: RequestedApiKeyReach,
    isCreate: boolean,
  ): Promise<void> {
    if (user.isApiKey !== true) {
      return;
    }

    const callerKey = user.apiKeyId
      ? await this.apiKeysService.findOne({
          id: user.apiKeyId,
          isRevoked: false,
          organizationId: user.organizationId,
        })
      : null;
    assertKeyWithinCaller(callerKey, requested, isCreate);
  }

  private trustedExistingOriginMetadata(
    apiKey: Parameters<ApiKeysService['resolveActionOrigin']>[0],
  ): Record<string, unknown> {
    const origin = this.apiKeysService.resolveActionOrigin(apiKey);
    if (origin !== ActionOrigin.CLI && origin !== ActionOrigin.UI) {
      return {};
    }
    const metadata =
      apiKey.metadata &&
      typeof apiKey.metadata === 'object' &&
      !Array.isArray(apiKey.metadata)
        ? (apiKey.metadata as Record<string, unknown>)
        : {};
    const proof = metadata[API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY];

    return {
      [API_KEY_ACTION_ORIGIN_METADATA_KEY]: origin,
      ...(typeof proof === 'string'
        ? { [API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY]: proof }
        : {}),
    };
  }

  @Post()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 5, windowMs: 60000 }) // Limit key creation to 5 per minute
  @ApiOperation({ summary: 'Create a new API key' })
  @ApiResponse({
    description: 'API key created successfully',
    status: HttpStatus.CREATED,
  })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async create(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() createApiKeyDto: CreateApiKeyDto,
  ) {
    // Check if user has reached API key limit (e.g., 10 keys)
    const existingKeys = await this.apiKeysService.findAll(
      {
        where: {
          isRevoked: false,
          organizationId: user.organizationId,
          userId: user.userId ?? user.id,
        },
      },
      { limit: 100, page: 1 },
    );

    if (existingKeys.docs.length >= MAX_ACTIVE_API_KEYS_PER_USER) {
      throw new HttpException(
        {
          detail: `You have reached the maximum number of API keys (${MAX_ACTIVE_API_KEYS_PER_USER}).`,
          title: 'API Key Limit Reached',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    await this.assertNoKeyPrivilegeEscalation(user, createApiKeyDto, true);

    const { apiKey, plainKey } = await this.apiKeysService.createWithKey({
      ...createApiKeyDto,
      ...(user.isApiKey === true && createApiKeyDto.scopes == null
        ? { scopes: scopesWithinCaller(user.scopes) }
        : {}),
      metadata: withoutReservedMetadata(createApiKeyDto.metadata),
      organizationId: user.organizationId,
      userId: user.userId ?? user.id,
    });

    // Add the plain key to the document for serialization (only on creation)
    const apiKeyWithPlainKey = {
      ...apiKey,
      key: plainKey, // This will only be shown once
    };

    return serializeSingle(request, ApiKeyFullSerializer, {
      ...apiKeyWithPlainKey,
      key: plainKey,
    });
  }

  @Get()
  @ApiKeyReadAccess()
  @ApiOperation({ summary: 'List all API keys for the current user' })
  @ApiResponse({
    description: 'List of API keys',
    status: HttpStatus.OK,
  })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findAll(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query() query: ApiKeysQueryDto,
  ) {
    const findAllQuery = {
      orderBy: { createdAt: -1 },
      where: {
        isRevoked: false,
        organizationId: user.organizationId,
        userId: user.userId ?? user.id,
        ...(query.label && {
          label: { mode: 'insensitive', contains: query.label },
        }),
        ...(query.description && {
          description: { mode: 'insensitive', contains: query.description },
        }),
        ...(query.search && {
          OR: [
            { label: { mode: 'insensitive', contains: query.search } },
            { description: { mode: 'insensitive', contains: query.search } },
          ],
        }),
      },
    };

    const result = await this.apiKeysService.findAll(findAllQuery, {
      limit: query.limit || 10,
      page: query.page || 1,
    });

    return serializeCollection(request, ApiKeySerializer, result);
  }

  @Get(':apiKeyId')
  @ApiKeyReadAccess()
  @ApiOperation({ summary: 'Get a specific API key' })
  @ApiResponse({
    description: 'API key details',
    status: HttpStatus.OK,
  })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findOne(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('apiKeyId') apiKeyId: string,
  ) {
    const apiKey = await this.apiKeysService.findOne({
      id: apiKeyId,
      organizationId: user.organizationId,
      userId: user.userId ?? user.id,
    });

    if (!apiKey) {
      throw new NotFoundException({
        message: 'The specified API key was not found.',
      });
    }

    return serializeSingle(request, ApiKeySerializer, apiKey);
  }

  @Patch(':apiKeyId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({ summary: 'Update an API key' })
  @ApiResponse({
    description: 'API key updated successfully',
    status: HttpStatus.OK,
  })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async update(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('apiKeyId') apiKeyId: string,
    @Body() updateApiKeyDto: UpdateApiKeyDto,
  ) {
    // Verify ownership before updating
    const existingKey = await this.apiKeysService.findOne({
      id: apiKeyId,
      organizationId: user.organizationId,
      userId: user.userId ?? user.id,
    });

    if (!existingKey) {
      throw new NotFoundException({
        message:
          'The specified API key was not found or you do not have permission to modify it.',
      });
    }

    const reach = updatedKeyReach(existingKey, updateApiKeyDto);
    await this.assertNoKeyPrivilegeEscalation(user, reach, false);

    if (updateApiKeyDto.defaultBrandId !== undefined) {
      await this.apiKeysService.assertValidDefaultBrandId(
        user.organizationId,
        updateApiKeyDto.defaultBrandId,
        readApiKeyAllowedBrandIds(existingKey.metadata),
      );
    }

    const updatedKey = await this.apiKeysService.patch(apiKeyId, {
      ...updateApiKeyDto,
      ...(updateApiKeyDto.metadata !== undefined
        ? {
            metadata: {
              ...withoutReservedMetadata(updateApiKeyDto.metadata),
              ...existingConnectGenfeedMetadata(existingKey.metadata),
              ...this.trustedExistingOriginMetadata(existingKey),
              ...existingMcpOAuthMetadata(existingKey.metadata),
              ...existingOperatorMetadata(existingKey.metadata),
              ...existingAgentSignupMetadata(existingKey.metadata),
              ...apiKeyAllowedBrandsMetadata(existingKey.metadata),
            },
          }
        : {}),
    });
    return serializeSingle(request, ApiKeySerializer, updatedKey);
  }

  @Post(':apiKeyId/rotate')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 5, windowMs: 60000 })
  @ApiOperation({ summary: 'Rotate an API key' })
  @ApiResponse({
    description: 'API key rotated successfully',
    status: HttpStatus.CREATED,
  })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async rotate(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('apiKeyId') apiKeyId: string,
  ) {
    const existingKey = await this.apiKeysService.findOne({
      id: apiKeyId,
      isRevoked: false,
      organizationId: user.organizationId,
      userId: user.userId ?? user.id,
    });

    if (!existingKey) {
      throw new NotFoundException({
        message:
          'The specified API key was not found or has already been revoked.',
      });
    }

    const existingMetadata =
      existingKey.metadata &&
      typeof existingKey.metadata === 'object' &&
      !Array.isArray(existingKey.metadata)
        ? (existingKey.metadata as Record<string, unknown>)
        : undefined;
    const metadata = {
      ...withoutReservedMetadata(existingMetadata),
      ...existingMcpOAuthMetadata(existingKey.metadata),
      ...existingOperatorMetadata(existingKey.metadata),
      ...existingAgentSignupMetadata(existingKey.metadata),
    };
    const existingOrigin = this.apiKeysService.resolveActionOrigin(existingKey);
    const trustedOrigin =
      existingOrigin === ActionOrigin.CLI || existingOrigin === ActionOrigin.UI
        ? existingOrigin
        : undefined;

    // The replacement keeps what the old key still reaches (#9130).
    const brandReach = await this.apiKeysService.resolveRotationBrandReach(
      user.organizationId,
      existingKey,
    );
    await this.assertNoKeyPrivilegeEscalation(
      user,
      {
        allowedBrandIds: brandReach.allowedBrandIds,
        allowedIps: existingKey.allowedIps,
        expiresAt: existingKey.expiresAt?.toISOString(),
        scopes: existingKey.scopes,
      },
      true,
    );
    const replacementInput = {
      ...brandReach,
      allowedIps: existingKey.allowedIps,
      category: this.toApiKeyCategory(existingKey.category),
      description: existingKey.description ?? undefined,
      expiresAt: existingKey.expiresAt?.toISOString(),
      label: existingKey.label,
      metadata,
      organizationId: user.organizationId,
      rateLimit: existingKey.rateLimit ?? undefined,
      scopes: existingKey.scopes,
      userId: user.userId ?? user.id,
    };
    const { apiKey, plainKey } = trustedOrigin
      ? await this.apiKeysService.rotateWithKey(
          apiKeyId,
          replacementInput,
          trustedOrigin,
        )
      : await this.apiKeysService.rotateWithKey(apiKeyId, replacementInput);

    return serializeSingle(request, ApiKeyFullSerializer, {
      ...apiKey,
      key: plainKey,
    });
  }

  @Post(':apiKeyId/verify-mcp')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 10, windowMs: 60000 })
  @ApiOperation({
    summary: 'Verify a selected API key against the configured MCP service',
  })
  @ApiResponse({
    description: 'Bounded MCP tool-discovery verification result',
    status: HttpStatus.OK,
  })
  async verifyMcpConnection(
    @CurrentUser() user: User,
    @Param('apiKeyId') apiKeyId: string,
    @Body() dto: VerifyMcpConnectionDto,
  ) {
    return this.mcpConnectionVerificationService.verify({
      apiKeyId,
      organizationId: user.organizationId,
      plainKey: dto.key,
      userId: user.userId ?? user.id,
    });
  }

  @Delete(':apiKeyId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({ summary: 'Revoke an API key' })
  @ApiResponse({
    description: 'API key revoked successfully',
    status: HttpStatus.OK,
  })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async revoke(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('apiKeyId') apiKeyId: string,
  ) {
    // Verify ownership before revoking
    const existingKey = await this.apiKeysService.findOne({
      id: apiKeyId,
      isRevoked: false,
      organizationId: user.organizationId,
      userId: user.userId ?? user.id,
    });

    if (!existingKey) {
      throw new NotFoundException({
        message:
          'The specified API key was not found or has already been revoked.',
      });
    }

    const revokedKey = await this.apiKeysService.revoke(apiKeyId);
    return serializeSingle(request, ApiKeySerializer, revokedKey);
  }

  @Post('validate')
  @ApiKeyReadAccess()
  @RateLimit({ limit: 30, windowMs: 60000 }) // 30 requests per minute
  @ApiOperation({ summary: 'Validate an API key (for testing)' })
  @ApiResponse({
    description: 'Validation result',
    status: HttpStatus.OK,
  })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async validate(@Body() body: ValidateApiKeyDto) {
    const apiKey = await this.apiKeysService.findByKey(body.key);

    if (!apiKey) {
      return {
        message: 'Invalid or expired API key',
        valid: false,
      };
    }

    return {
      expiresAt: apiKey.expiresAt,
      label: apiKey.label,
      scopes: apiKey.scopes,
      valid: true,
    };
  }
}
