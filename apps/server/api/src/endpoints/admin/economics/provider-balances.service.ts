import { CacheService } from '@api/services/cache/cache.service';
import {
  ACTIVITY_DAYS,
  refusalKey,
} from '@api/services/integrations/_shared/provider-balance.util';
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
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly redis: RedisService,
    private readonly logger: LoggerService,
  ) {}

  async getBalances(refresh = false): Promise<IProviderBalanceReport> {
    // Never let a brand-limited execution join a cross-platform read, even
    // when the report already exists or another caller is loading it.
    if (!mayShareCache())
      throw new ForbiddenException('Super admin session required');
    if (this.pending !== undefined) return this.pending;
    if (!refresh && this.cached && this.cached.until > Date.now())
      return this.cached.report;
    this.pending = this.load();
    try {
      const report = await this.pending;
      this.cached = { report, until: Date.now() + CACHE_MS };
      return report;
    } finally {
      this.pending = undefined;
    }
  }

  private async load(): Promise<IProviderBalanceReport> {
    const reads = PLATFORM_PROVIDERS.flatMap((provider) => {
      const key = this.config.get(provider.key);
      return typeof key === 'string' && key.trim()
        ? [this.read(provider, key.trim())]
        : [];
    });
    if (!reads.length) return { providers: [] };
    const [providers, activity] = await Promise.all([
      Promise.all(reads),
      bounded(this.activity()),
    ]);
    for (const row of providers) {
      const recorded = activity?.find((item) => item.provider === row.provider);
      row.lastSuccessAt = recorded?.lastSuccessAt?.toISOString() ?? null;
      row.estimatedSpendUsd =
        recorded?.costMicros == null
          ? null
          : Number(recorded.costMicros) / 1_000_000;
    }
    return { providers };
  }

  private async read(
    provider: PlatformProvider,
    key: string,
  ): Promise<IProviderBalance> {
    const { name, provider: id } = provider;
    const refusal =
      id === 'fal' || id === 'replicate'
        ? bounded(this.cache.get<string>(refusalKey(id)))
        : null;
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
        void this.reportLowBalance(row).catch(() => undefined);
      }
    } catch (error) {
      row.status = 'error';
      row.reason = failureReason(error, provider);
    }
    row.checkedAt = new Date().toISOString();
    const timestamp = await refusal;
    if (timestamp && Date.parse(timestamp) >= Date.now() - ACTIVITY_MS)
      row.lastRefusalAt = new Date(timestamp).toISOString();
    return row;
  }

  /** One alert across API instances until an observed recovery. A cache outage
   * must not flood Sentry or hold up a balance read. */
  private async reportLowBalance(row: IProviderBalance) {
    const redis = this.redis.getPublisher();
    if (redis?.status !== 'ready') return;
    const key = `platform:provider:${row.provider}:low`;
    if (row.status === 'ok') {
      await redis.del(key);
      return;
    }
    if ((await redis.set(key, '1', 'NX')) !== 'OK') return;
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

  private async activity(): Promise<Activity[]> {
    const since = new Date(Date.now() - ACTIVITY_MS);
    // tenant-scope-ignore: superadmin platform ledger only. A reserved job or
    // recorded charge alone does not establish a successful generation.
    // sql-risk-audit: ignore raw-sql-review -- Both ledgers use their (isDeleted, createdAt) indexes over 30 days, join ingredients by primary key and return one aggregate per provider.
    return this.prisma.$queryRaw<Activity[]>(Prisma.sql`
      SELECT provider, MAX(success) AS "lastSuccessAt", SUM(cost)::bigint AS "costMicros"
      FROM (
        SELECT m.provider, i."generationCompletedAt" AS success, m."vendorCostMicros" AS cost
        FROM "media_vendor_costs" m
        LEFT JOIN "ingredients" i ON i.id=m."ingredientId" AND i."organizationId"=m."organizationId"
          AND i."isDeleted"=false AND i."generationCompletedAt" >= ${since}
        WHERE m."isByok"=false AND m."isDeleted"=false AND m."createdAt">=${since}
          AND m."costEvidence" IS DISTINCT FROM 'byok'
          AND (m."workflowExecutionId" IS NULL OR m."costEvidence" IN ('observed','calculated'))
        UNION ALL
        SELECT l.provider, l."createdAt", l."vendorCostMicros"
        FROM "llm_vendor_costs" l
        WHERE l."isByok"=false AND l."isDeleted"=false AND l."createdAt">=${since}
          AND l."costEvidence" IS DISTINCT FROM 'byok'
          AND (l."workflowExecutionId" IS NULL OR l."costEvidence" IN ('observed','calculated'))
      ) jobs GROUP BY provider
    `);
  }
}
