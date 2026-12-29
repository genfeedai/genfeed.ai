import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import {
  ConnectCredentialDto,
  CreateCredentialVerifyDto,
} from '@api/collections/credentials/dto/create-credential.dto';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import {
  claimOAuthVerifyCredential,
  verifiedOAuthState,
} from '@api/collections/credentials/utils/oauth-verify-claim.util';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { GoogleSearchConsoleService } from '@api/services/integrations/google-search-console/services/google-search-console.service';
import { GoogleSearchConsoleOAuthService } from '@api/services/integrations/google-search-console/services/google-search-console-oauth.service';
import {
  ApiKeyScope,
  CredentialPlatform,
  MemberRole,
} from '@genfeedai/contracts';
import type { GoogleSearchConsoleDimension } from '@genfeedai/contracts/interfaces';
import {
  CredentialOAuthSerializer,
  CredentialSerializer,
  GoogleSearchConsoleSearchAnalyticsSerializer,
  GoogleSearchConsoleSiteSerializer,
} from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { SelectSearchPropertyDto } from '../dto/select-search-property.dto';
import { OrganicSearchService } from '../services/organic-search.service';

const DEFAULT_GSC_DIMENSIONS: GoogleSearchConsoleDimension[] = [
  'query',
  'page',
  'country',
  'device',
];

@AutoSwagger()
@UseGuards(RolesGuard)
@Controller('services/google-search-console')
export class GoogleSearchConsoleController {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly brandsService: BrandsService,
    private readonly credentialsService: CredentialsService,
    private readonly googleSearchConsoleOAuthService: GoogleSearchConsoleOAuthService,
    private readonly googleSearchConsoleService: GoogleSearchConsoleService,
    private readonly loggerService: LoggerService,
    private readonly organic: OrganicSearchService,
  ) {}

  @Get('connect-readiness')
  @RequiredScopes(ApiKeyScope.ADMIN)
  getConnectReadiness() {
    return {
      status: this.googleSearchConsoleOAuthService.isConfigured()
        ? 'available'
        : 'unavailable',
    };
  }
  @Post('connect')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  async connect(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() createCredentialDto: ConnectCredentialDto,
  ) {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${caller} started`);

    const brand = await this.brandsService.findOne({
      id: createCredentialDto.brandId,
      organizationId: user.organizationId,
    });

    if (
      !brand ||
      (user.allowedBrandIds && !user.allowedBrandIds.includes(brand.id))
    ) {
      throw new HttpException(
        {
          detail: 'You do not have access to this brand',
          title: 'Invalid payload',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    const { state } = await this.credentialsService.beginOAuthForBrand(
      brand,
      user.userId ?? user.id,
      CredentialPlatform.GOOGLE_SEARCH_CONSOLE,
      {
        isConnected: false,
      },
    );

    const url = this.googleSearchConsoleOAuthService.generateAuthUrl(state);
    return serializeSingle(request, CredentialOAuthSerializer, { url });
  }

  @Post('verify')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  async verify(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() body: CreateCredentialVerifyDto,
  ) {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${caller} started`);

    if (!body.code || !body.state) {
      throw new HttpException(
        {
          detail: 'Missing required OAuth parameters',
          title: 'Invalid payload',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    const claim = await claimOAuthVerifyCredential(
      this.credentialsService,
      body.state,
      CredentialPlatform.GOOGLE_SEARCH_CONSOLE,
      user,
    );
    if (claim?.alreadyConnected) {
      return serializeSingle(request, CredentialSerializer, claim.credential);
    }
    const credential = claim?.credential;

    if (!credential) {
      throw new HttpException(
        {
          detail: 'Google Search Console credential not found',
          title: 'OAuth Error',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    const tokens =
      await this.googleSearchConsoleOAuthService.exchangeAuthCodeForAccessToken(
        body.code,
      );
    const sites = await this.readableSites(tokens.accessToken);
    if (!sites.length)
      throw new BadRequestException(
        'No readable Google Search Console properties found.',
      );
    const connection = {
      accessToken: tokens.accessToken,
      accessTokenExpiry: tokens.expiresIn
        ? new Date(Date.now() + tokens.expiresIn * 1000)
        : undefined,
      refreshToken: tokens.refreshToken,
    };
    const only = sites.length === 1 ? sites[0] : undefined;
    const updated = only
      ? await this.credentialsService.connectAccount(
          credential.id,
          credential.organizationId,
          { handle: only.siteUrl, id: only.siteUrl, name: only.siteUrl },
          connection,
        )
      : await this.credentialsService.patch(credential.id, {
          ...connection,
          isConnected: false,
          isDeleted: false,
          oauthState: verifiedOAuthState(body.state),
        });
    return serializeSingle(request, CredentialSerializer, updated);
  }

  private async readableSites(token: string) {
    const sites = await this.googleSearchConsoleService.listSites(token);
    return sites.filter(
      (site) =>
        site.siteUrl &&
        ['siteOwner', 'siteFullUser', 'siteRestrictedUser'].includes(
          site.permissionLevel,
        ),
    );
  }

  private async pendingSites(user: User, id: string) {
    const credential = await this.credentialsService.findOne({
      id,
      organizationId: user.organizationId,
      userId: user.userId ?? user.id,
      platform: CredentialPlatform.GOOGLE_SEARCH_CONSOLE,
      isConnected: false,
    });
    if (
      !credential?.accessToken ||
      credential.externalId ||
      credential.isConnected ||
      credential.isDeleted ||
      !credential.brandId ||
      (user.allowedBrandIds &&
        !user.allowedBrandIds.includes(credential.brandId))
    )
      throw new BadRequestException('No pending Search Console connection.');
    return this.readableSites(EncryptionUtil.decrypt(credential.accessToken));
  }

  @TenantReadPolicy('owner')
  @Get(':credentialId/accounts')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  async listProperties(
    @CurrentUser() user: User,
    @Param('credentialId') id: string,
  ) {
    return { properties: await this.pendingSites(user, id) };
  }

  @Post(':credentialId/select-account')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  async selectProperty(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('credentialId') id: string,
    @Body() body: SelectSearchPropertyDto,
  ) {
    const site = (await this.pendingSites(user, id)).find(
      (item) => item.siteUrl === body.siteUrl,
    );
    if (!site)
      throw new BadRequestException(
        'Select a property available to this Google account.',
      );
    const connected = await this.credentialsService.connectAccount(
      id,
      user.organizationId,
      { handle: site.siteUrl, id: site.siteUrl, name: site.siteUrl },
      {},
    );
    return serializeSingle(request, CredentialSerializer, connected);
  }

  @TenantReadPolicy('owner')
  @Get('report')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async report(
    @CurrentUser() user: User,
    @Query('brandId') brandId: string,
    @Query('siteUrl') siteUrl?: string,
    @Query('days') days?: string,
    @Query('archive') archive?: string,
    @Query('propertiesOnly') propertiesOnly?: string,
  ) {
    if (
      !brandId ||
      (user.allowedBrandIds && !user.allowedBrandIds.includes(brandId))
    )
      throw new BadRequestException('Choose an accessible brand.');
    return this.organic.read({
      organizationId: user.organizationId,
      userId: user.userId ?? user.id,
      brandId,
      siteUrl,
      days: days ? Number(days) : 28,
      archive: archive === 'true',
      propertiesOnly: propertiesOnly === 'true',
    });
  }

  @TenantReadPolicy('owner')
  @Get('sites')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async listSites(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query('brandId') brandId?: string,
    @Query('credentialId') credentialId?: string,
  ) {
    const { accessToken, externalId } = await this.getAccessTokenFromCredential(
      user,
      brandId,
      credentialId,
    );
    const sites = await this.googleSearchConsoleService.listSites(accessToken);

    return serializeCollection(request, GoogleSearchConsoleSiteSerializer, {
      docs: sites.filter((site) => site.siteUrl === externalId),
    });
  }

  @TenantReadPolicy('owner')
  @Get('search-analytics')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async getSearchAnalytics(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query('siteUrl') siteUrl: string,
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string,
    @Query('dimensions') dimensions?: string | string[],
    @Query('rowLimit') rowLimit?: string,
    @Query('startRow') startRow?: string,
    @Query('brandId') brandId?: string,
    @Query('credentialId') credentialId?: string,
  ) {
    if (!siteUrl || !startDate || !endDate) {
      throw new HttpException(
        {
          detail: 'siteUrl, startDate, and endDate are required',
          title: 'Invalid payload',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    const { accessToken } = await this.getAccessTokenFromCredential(
      user,
      brandId,
      credentialId,
      siteUrl,
    );
    const result = await this.googleSearchConsoleService.getSearchAnalytics(
      accessToken,
      {
        dimensions: this.parseDimensions(dimensions),
        endDate,
        rowLimit: rowLimit ? Number(rowLimit) : undefined,
        siteUrl,
        startDate,
        startRow: startRow ? Number(startRow) : undefined,
      },
    );

    return serializeSingle(
      request,
      GoogleSearchConsoleSearchAnalyticsSerializer,
      result,
    );
  }

  private parseDimensions(
    value?: string | string[],
  ): GoogleSearchConsoleDimension[] {
    const raw = Array.isArray(value)
      ? value.flatMap((item) => item.split(','))
      : (value?.split(',') ?? []);
    const dimensions = raw
      .map((dimension) => dimension.trim())
      .filter((dimension): dimension is GoogleSearchConsoleDimension =>
        DEFAULT_GSC_DIMENSIONS.concat('date', 'searchAppearance').includes(
          dimension as GoogleSearchConsoleDimension,
        ),
      );

    return dimensions.length ? dimensions : DEFAULT_GSC_DIMENSIONS;
  }

  /**
   * A brand may hold several Search Console accounts. `credentialId` names the
   * one to read as; without it the first connected account for this user and
   * brand answers, which is only unambiguous while there is exactly one.
   */
  private async getAccessTokenFromCredential(
    user: User,
    brandId?: string,
    credentialId?: string,
    siteUrl?: string,
  ) {
    if (
      !brandId ||
      (user.allowedBrandIds && !user.allowedBrandIds.includes(brandId))
    )
      throw new BadRequestException('Choose an accessible brand.');
    const credential = await this.credentialsService.findOneSelect(
      {
        brandId,
        ...(siteUrl ? { externalId: siteUrl } : {}),
        ...(credentialId ? { id: credentialId } : {}),
        isConnected: true,
        organizationId: user.organizationId,
        platform: CredentialPlatform.GOOGLE_SEARCH_CONSOLE,
        userId: user.userId ?? user.id,
      },
      { accessToken: true, externalId: true },
    );

    if (
      !credential?.accessToken ||
      !credential.externalId ||
      (siteUrl && siteUrl !== credential.externalId)
    ) {
      throw new HttpException(
        {
          detail:
            'Google Search Console credential not found. Please connect Search Console first.',
          title: 'Credential not found',
        },
        HttpStatus.NOT_FOUND,
      );
    }

    return {
      accessToken: EncryptionUtil.decrypt(credential.accessToken),
      externalId: credential.externalId,
    };
  }
}
