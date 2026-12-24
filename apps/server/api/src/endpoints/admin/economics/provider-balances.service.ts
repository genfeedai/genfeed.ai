import { CacheService } from '@api/services/cache/cache.service';
import {
  ACTIVITY_DAYS,
  refusalKey,
} from '@api/services/integrations/_shared/provider-balance.util';
import {
  isTwitterCreditsDepletedError,
  X_CREDITS_DEPLETED_ERROR,
} from '@api/services/integrations/twitter/utils/twitter-api-error.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type {
  IProviderBalance,
  IProviderBalanceReport,
} from '@genfeedai/contracts/interfaces';
import { Prisma } from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import type { ProviderBalanceFailure } from '@libs/logger/sentry-error-reporter';
import { mayShareCache } from '@libs/prisma/brand-limit.context';
import { RedisService } from '@libs/redis/redis.service';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import { ForbiddenException, Injectable } from '@nestjs/common';
import { firstValueFrom, from, timeout } from 'rxjs';
import {
  PLATFORM_PROVIDERS,
  type PlatformProvider,
} from './provider-balance-readers';

const CACHE_MS = 60_000;
const ACTIVITY_MS = ACTIVITY_DAYS * 86_400_000;
interface Activity {
  provider: string;
  lastSuccessAt: Date | null;
  costMicros: bigint | null;
}

async function bounded<T>(result: Promise<T>): Promise<T | null> {
  return firstValueFrom(from(result).pipe(timeout(2500))).catch(() => null);
}

function failureReason(error: unknown, provider: PlatformProvider) {
  const status = (error as { response?: { status?: number } } | null)?.response
    ?.status;
  if (status === 401 || status === 403)
    return `Key rejected. Check ${provider.permission ?? 'billing read permission'}.`;
  if (status === 429) return 'Provider rate limit reached. Try again later.';
  if (status === undefined)
    return 'The provider timed out or returned an unreadable balance.';
  return 'The provider could not return a balance.';
}

function lowThreshold(
  provider: string,
  unit: NonNullable<IProviderBalance['unit']>,
) {
  if (unit === 'characters') return 10_000;
  if (unit === 'tokens') return 500;
  if (unit === 'credits') return provider === 'crun' ? 100 : 10;
  if (unit === 'JPY') return 750;
  if (unit === 'INR') return 450;
  if (unit === 'BRL') return 25;
  return provider === 'fal' ? 10 : 5;
}

@Traced()
@Injectable()
export class ProviderBalancesService {
  private cached?: { until: number; report: IProviderBalanceReport };
  private pending?: Promise<IProviderBalanceReport>;

  constructor(
    private readonly config: ConfigService,
    private readonly http: HttpService,
    private readonly redis: RedisService,
    private readonly logger: LoggerService,
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  async getBalances(refresh = false): Promise<IProviderBalanceReport> {
    // Never let a brand-limited execution join a cross-platform read, even
    // when the report already exists or another caller is loading it.
    if (!mayShareCache())
      throw new ForbiddenException('Super admin session required');
    if (this.pending !== undefined) return this.pending;
    if (!refresh && this.cached && this.cached.until > Date.now())
      return this.cached.report;
    this.pending = this.readConfigured({ includeActivity: true }).then(
      (providers) => ({ providers }),
    );
    try {
      const report = await this.pending;
      this.cached = { report, until: Date.now() + CACHE_MS };
      return report;
    } finally {
      this.pending = undefined;
    }
  }

  /** The worker only checks the ledger for refusals without a readable balance. */
  async readConfigured({
    includeActivity = false,
  } = {}): Promise<IProviderBalance[]> {
    if (!mayShareCache())
      throw new ForbiddenException('Super admin session required');
    const activity = includeActivity ? bounded(this.activity()) : null;
    const reads = PLATFORM_PROVIDERS.flatMap((provider) => {
      const key = this.config.get(provider.key);
      if (typeof key === 'string' && key.trim())
        return [this.read(provider, key.trim())];
      // A publishing app may have OAuth credentials but no app-only bearer.
      if (
        provider.provider === 'twitter' &&
        this.config.get('TWITTER_CLIENT_ID')?.trim()
      )
        return [this.read(provider, '')];
      return [];
    });
    const rows = await Promise.all(reads);
    const pending = rows
      .filter((row) => row.status === 'unavailable' && row.lastRefusalAt)
      .map((row) => row.provider);
    if (!activity && !pending.length) return rows;
    const evidence = await (activity ?? bounded(this.activity(pending)));
    // A failed ledger read is not proof that there was no later success.
    if (!evidence) return rows;
    await Promise.all(
      rows.map(async (row) => {
        const recorded = evidence.find(
          (item) => item.provider === row.provider,
        );
        row.lastSuccessAt = recorded?.lastSuccessAt?.toISOString() ?? null;
        if (includeActivity && recorded?.costMicros != null)
          row.estimatedSpendUsd = Number(recorded.costMicros) / 1_000_000;
        if (row.status !== 'unavailable' || !row.lastRefusalAt) return;
        if (!row.lastSuccessAt || row.lastRefusalAt > row.lastSuccessAt) {
          row.status = 'out-of-credit';
          row.reason += '. Credit refusal with no later successful job.';
        }
        await bounded(this.reportLowBalance(row));
      }),
    );
    return rows;
  }

  private async read(
    provider: PlatformProvider,
    key: string,
  ): Promise<IProviderBalance> {
    const { name, provider: id } = provider;
    const row: IProviderBalance = {
      name,
      provider: id,
      balance: null,
      unit: null,
      status: 'unavailable',
      reason: `Balance not available from ${name}`,
      checkedAt: new Date().toISOString(),
      estimatedSpendUsd: null,
      lastSuccessAt: null,
      lastRefusalAt: null,
    };
    if (!key) {
      row.status = 'error';
      row.reason = 'X app bearer token is not configured.';
      return row;
    }
    const refusal =
      !provider.read || id === 'fal'
        ? bounded(this.cache.get<string>(refusalKey(id)))
        : null;
    try {
      const account = provider.accountKey
        ? this.config.get(provider.accountKey)
        : undefined;
      const value = await provider.read?.(
        this.http,
        key,
        typeof account === 'string' ? account.trim() : undefined,
      );
      if (value) {
        const { balance, unit, note } = value;
        const threshold = lowThreshold(id, unit);
        row.balance = balance;
        row.unit = unit;
        row.status =
          balance <= 0 ? 'out-of-credit' : balance <= threshold ? 'low' : 'ok';
        row.reason = [
          note,
          row.status === 'ok'
            ? 'Balance above threshold'
            : row.status === 'low'
              ? `At or below ${threshold.toLocaleString('en-US')} ${unit}`
              : 'No remaining balance',
        ]
          .filter(Boolean)
          .join(' · ');
      }
    } catch (error) {
      const response = (error as { response?: unknown } | null)?.response;
      if (id === 'twitter' && isTwitterCreditsDepletedError(response)) {
        row.status = 'out-of-credit';
        row.reason = X_CREDITS_DEPLETED_ERROR;
      } else {
        row.status = 'error';
        row.reason = failureReason(error, provider);
      }
    }
    row.checkedAt = new Date().toISOString();
    const timestamp = await refusal;
    if (timestamp && Date.parse(timestamp) >= Date.now() - ACTIVITY_MS)
      row.lastRefusalAt = new Date(timestamp).toISOString();
    if (row.status !== 'error' && row.status !== 'unavailable')
      await bounded(this.reportLowBalance(row));
    return row;
  }

  /** One alert across API and worker instances until an observed recovery. A cache outage
   * must not flood Sentry or hold up a balance read. */
  private async reportLowBalance(row: IProviderBalance) {
    const redis = this.redis.getPublisher();
    if (redis?.status !== 'ready') return;
    const key = `platform:provider:${row.provider}:low`;
    if (row.status === 'ok' || row.status === 'unavailable') {
      await redis.del(key);
      return;
    }
    if (row.lastRefusalAt && row.balance === null) {
      // A success and another refusal can both occur between hourly sweeps.
      // Atomically remember the refusal until its evidence expires.
      const previous = await redis.set(
        key,
        row.lastRefusalAt,
        'PXAT',
        Date.parse(row.lastRefusalAt) + ACTIVITY_MS,
        'GET',
      );
      if (previous && (!row.lastSuccessAt || previous >= row.lastSuccessAt))
        return;
    } else if ((await redis.set(key, '1', 'NX')) !== 'OK') return;
    const providerBalance: ProviderBalanceFailure = {
      provider: row.provider,
      failure: row.status === 'low' ? 'low-balance' : 'insufficient-credit',
    };
    const message = `Platform provider balance is ${row.status}: ${row.name}`;
    this.logger.error(
      message,
      Object.assign(new Error(message), { providerBalance }),
    );
  }

  private async activity(providers?: string[]): Promise<Activity[]> {
    const since = new Date(Date.now() - ACTIVITY_MS);
    const filter = providers
      ? Prisma.sql`IN (${Prisma.join(providers)})`
      : null;
    // tenant-scope-ignore: superadmin and scheduled platform checks only. A reserved job or
    // recorded charge alone does not establish a successful generation.
    // sql-risk-audit: ignore raw-sql-review -- Both ledgers use their (isDeleted, createdAt) indexes over 30 days, join ingredients by primary key and return one aggregate per provider.
    return this.prisma.$queryRaw<Activity[]>(Prisma.sql`
      SELECT provider, MAX(success) AS "lastSuccessAt", SUM(cost)::bigint AS "costMicros"
      FROM (
        SELECT m.provider, i."generationCompletedAt" AS success, m."vendorCostMicros" AS cost
        FROM "media_vendor_costs" m
        LEFT JOIN "ingredients" i ON i.id=m."ingredientId" AND i."organizationId"=m."organizationId"
          AND i."isDeleted"=false AND i."generationCompletedAt" >= ${since}
        WHERE m."isByok"=false ${filter ? Prisma.sql`AND m.provider ${filter}` : Prisma.empty} AND m."isDeleted"=false AND m."createdAt">=${since}
          AND m."costEvidence" IS DISTINCT FROM 'byok'
          AND (m."workflowExecutionId" IS NULL OR m."costEvidence" IN ('observed','calculated'))
        UNION ALL
        SELECT l.provider, l."createdAt", l."vendorCostMicros"
        FROM "llm_vendor_costs" l
        WHERE l."isByok"=false ${filter ? Prisma.sql`AND l.provider ${filter}` : Prisma.empty} AND l."isDeleted"=false AND l."createdAt">=${since}
          AND l."costEvidence" IS DISTINCT FROM 'byok'
          AND (l."workflowExecutionId" IS NULL OR l."costEvidence" IN ('observed','calculated'))
      ) jobs GROUP BY provider
    `);
  }
}
