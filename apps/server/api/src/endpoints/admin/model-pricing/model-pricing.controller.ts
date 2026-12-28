import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { AdminModelPricingService } from '@api/endpoints/admin/model-pricing/model-pricing.service';
import { ProviderPriceSyncService } from '@api/endpoints/admin/model-pricing/provider-price-sync.service';
import { ProviderRetirementService } from '@api/endpoints/admin/model-pricing/provider-retirement.service';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope, ModelCategory } from '@genfeedai/contracts';
import {
  PROVIDER_MODEL_FETCH_PROVIDERS,
  PROVIDER_PRICE_SYNC_TASKS,
  type ProviderPriceSyncProvider,
} from '@genfeedai/contracts/queue';
import { ModelPricingReportSerializer } from '@genfeedai/serializers';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';

const APPROVE_RATES_PATH_PATTERN = /\/[^/]+\/approve-rates$/;
const PROVIDER_NAME_PATTERN = /^[a-z0-9-]+$/;
const PROVIDER_ENDPOINT_PATTERN = /^[\w-]+(?:\/[\w-][\w.-]*)+$/;

const modelIdSchema = z.string().trim().min(1).max(200);
const approveBodySchema = z
  .object({ expectedPendingVersion: z.string().min(1).max(500) })
  .strict();
const syncProviders = Object.keys(
  PROVIDER_PRICE_SYNC_TASKS,
) as ProviderPriceSyncProvider[];
const fixBodySchema = z
  .object({ modelIds: z.array(modelIdSchema).max(500).optional() })
  .strict();
const fetchBodySchema = z
  .object({
    category: z.enum(ModelCategory),
    endpoint: z.string().trim().max(200).regex(PROVIDER_ENDPOINT_PATTERN),
    provider: z.enum(PROVIDER_MODEL_FETCH_PROVIDERS),
  })
  .strict();
const usageQuerySchema = z
  .object({ days: z.coerce.number().int().min(1).max(365).default(30) })
  .strict();
const retireBodySchema = z.object({ isDryRun: z.boolean() }).strict();
const providerSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(PROVIDER_NAME_PATTERN);
const syncBodySchema = z
  .object({ provider: z.enum(['all', ...syncProviders]).default('all') })
  .strict();

@Controller('admin/model-pricing')
@UseGuards(IpWhitelistGuard, SuperAdminGuard, RolesGuard)
export class AdminModelPricingController {
  constructor(
    private readonly pricing: AdminModelPricingService,
    private readonly priceSync: ProviderPriceSyncService,
    private readonly retirement: ProviderRetirementService,
  ) {}

  @Get()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  async getReport(@Req() request: Request) {
    return serializeSingle(
      request,
      ModelPricingReportSerializer,
      await this.pricing.getReport(this.reportSource(request)),
    );
  }

  /** Runs and vendor cost per model over the last `days` days, across every organization. */
  @Get('usage')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  async getUsage(@Query() query: unknown) {
    const parsed = usageQuerySchema.safeParse(query ?? {});
    if (!parsed.success)
      throw new BadRequestException(
        'days must be a whole number from 1 to 365',
      );
    return this.pricing.getUsage(parsed.data.days);
  }

  /**
   * Queue the provider price import now instead of waiting for the daily
   * schedule. The import lands pending rates; approving them stays a separate,
   * explicit step.
   */
  @Post('sync')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(202)
  @RateLimit({ limit: 5, scope: 'user', windowMs: 60_000 })
  // body-validation-audit: ignore - parsed with a zod schema in this handler
  async sync(@Body() body: unknown) {
    const parsed = syncBodySchema.safeParse(body ?? {});
    if (!parsed.success)
      throw new BadRequestException(
        `provider must be one of: all, ${syncProviders.join(', ')}`,
      );
    const providers =
      parsed.data.provider === 'all' ? syncProviders : [parsed.data.provider];
    return { queued: await this.priceSync.enqueue(providers) };
  }

  /**
   * "Fetch now": queue a read of one provider model by endpoint, so a model a
   * provider launched today is listed for review without waiting for the
   * daily watcher. It lands a pending row; approval is the registry review
   * (`PATCH /models/:id` with `reviewStatus: approved`).
   */
  @Post('fetch')
  @RolesDecorator('superadmin')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(202)
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  // body-validation-audit: ignore - parsed with a zod schema in this handler
  async fetchModel(@Body() body: unknown) {
    const parsed = fetchBodySchema.safeParse(body ?? {});
    if (!parsed.success)
      throw new BadRequestException(
        `provider (${PROVIDER_MODEL_FETCH_PROVIDERS.join(', ')}), endpoint (owner/name) and category are required`,
      );
    if (await this.retirement.isRetired(parsed.data.provider))
      throw new ConflictException(
        `${parsed.data.provider} is retired. Restore it before fetching its models.`,
      );
    return this.priceSync.enqueueModelFetch(parsed.data);
  }

  /**
   * Retire a provider: its platform models are retired with it and routing to
   * it stops. `isDryRun` lists the models and the categories that lose their
   * default without changing anything.
   */
  @Post('providers/:provider/retire')
  @RolesDecorator('superadmin')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(200)
  @RateLimit({ limit: 5, scope: 'user', windowMs: 60_000 })
  async retireProvider(
    @Param('provider') provider: string,
    @Body() body: unknown, // body-validation-audit: ignore - parsed with a zod schema in this handler
  ) {
    const parsedProvider = providerSchema.safeParse(provider);
    const parsed = retireBodySchema.safeParse(body ?? {});
    if (!parsedProvider.success || !parsed.success)
      throw new BadRequestException('isDryRun (true or false) is required');
    return this.retirement.retire(parsedProvider.data, parsed.data.isDryRun);
  }

  /** Undo a provider retirement; its models come back one approval at a time. */
  @Post('providers/:provider/restore')
  @RolesDecorator('superadmin')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(200)
  @RateLimit({ limit: 5, scope: 'user', windowMs: 60_000 })
  async restoreProvider(@Param('provider') provider: string) {
    const parsedProvider = providerSchema.safeParse(provider);
    if (!parsedProvider.success)
      throw new BadRequestException('Invalid provider');
    return this.retirement.restore(parsedProvider.data);
  }

  /**
   * "Fix pricing" / "Fix all pricing": approve the pending provider rates of
   * the given models (every model that needs it when none are given) and queue
   * the provider price import for models that have no rates loaded yet.
   */
  @Post('fix')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(200)
  @RateLimit({ limit: 5, scope: 'user', windowMs: 60_000 })
  // body-validation-audit: ignore - parsed with a zod schema in this handler
  async fix(@Req() request: Request, @Body() body: unknown) {
    const parsed = fixBodySchema.safeParse(body ?? {});
    if (!parsed.success)
      throw new BadRequestException('modelIds must be a list of model ids');
    const fixedBy = request.context?.userId;
    if (!fixedBy) throw new UnauthorizedException();
    const result = await this.pricing.fixPricing(fixedBy, parsed.data.modelIds);
    const providers = [
      ...new Set(result.syncQueued.map((entry) => entry.provider)),
    ].filter((provider): provider is ProviderPriceSyncProvider =>
      syncProviders.includes(provider as ProviderPriceSyncProvider),
    );
    if (providers.length > 0) await this.priceSync.enqueue(providers);
    return result;
  }

  /**
   * Promote a provider's pending rates to the reviewed contract (#6196). Under
   * the same superadmin and IP allowlist guards as the report; returns the
   * refreshed report.
   */
  @Post(':modelId/approve-rates')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  async approveRates(
    @Req() request: Request,
    @Param('modelId') modelId: string,
    @Body() body: unknown, // body-validation-audit: ignore - parsed with a zod schema in this handler
  ) {
    if (!modelIdSchema.safeParse(modelId).success)
      throw new BadRequestException('Invalid identifier');
    const parsed = approveBodySchema.safeParse(body);
    if (!parsed.success)
      throw new BadRequestException('expectedPendingVersion is required');
    const approvedBy = request.context?.userId;
    if (!approvedBy) throw new UnauthorizedException();
    await this.pricing.approveRates(
      modelId,
      approvedBy,
      parsed.data.expectedPendingVersion,
    );
    return serializeSingle(
      request,
      ModelPricingReportSerializer,
      await this.pricing.getReport(
        this.reportSource(request).replace(APPROVE_RATES_PATH_PATTERN, ''),
      ),
    );
  }

  private reportSource(request: Request): string {
    return `${request.protocol}://${request.get('host')}${request.originalUrl.split('?')[0]}`;
  }
}
