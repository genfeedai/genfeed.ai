import { randomUUID } from 'node:crypto';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { writeNotificationOutbox } from '@api/services/activity-recording/notification-outbox.writer';
import { operatorWhere } from '@api/services/activity-recording/operator-recipients.util';
import { CacheClientService } from '@api/services/cache/cache-client.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { IProviderBalance } from '@genfeedai/contracts/interfaces';
import { buildSystemEmailHtml } from '@helpers/email/system-email.helper';
import { buildAlertEmailBody } from '@helpers/email/system-email-templates.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import type { ProviderBalanceFailure } from '@libs/logger/sentry-error-reporter';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { RedisService } from '@libs/redis/redis.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import { ACTIVITY_DAYS, refusalKey } from './provider-balance.util';

const names = {
  replicate: 'Replicate',
  fal: 'fal.ai',
  twitter: 'X',
  crun: 'Crun',
  openrouter: 'OpenRouter',
  apify: 'Apify',
  heygen: 'HeyGen',
  higgsfield: 'Higgsfield',
  bfl: 'BFL',
  google: 'Google',
  runway: 'Runway',
  xai: 'xAI',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  hedra: 'Hedra',
} as const;
export type CreditProvider = keyof typeof names;
const ANTHROPIC_LOW_CREDIT = /credit balance is too low/i;
const DAY = 86_400_000;

// Preserve the cache's JSON timestamp format. A sweep can retry a missed
// dispatch, but can never reopen an outage cleared by a concurrent success.
// The lease covers the transaction. Durable idempotency keys survive retries.
const CLAIM_PROVIDER_ALERT = `
local since = redis.call('GET', KEYS[1])
local id = redis.call('HGET', KEYS[2], 'id')
if ARGV[1] == 'refused' and not id then since = nil end
if not since then
  if ARGV[1] ~= 'refused' then return end
  since = ARGV[2]
  redis.call('SET', KEYS[1], since)
  redis.call('DEL', KEYS[2])
  id = nil
end
if ARGV[1] == 'refused' then redis.call('PEXPIRE', KEYS[1], ARGV[3]) end
if not id then
  if ARGV[1] == 'sweep' then return end
  id = ARGV[4]
  redis.call('HSET', KEYS[2], 'id', id)
end
redis.call('PEXPIRE', KEYS[2], ARGV[3])
local phase = 'first'
if redis.call('HEXISTS', KEYS[2], 'first') == 1 then
  if since > ARGV[5] or redis.call('HEXISTS', KEYS[2], 'reminder') == 1 then return end
  phase = 'reminder'
end
local lease = redis.call('HGET', KEYS[2], 'lease')
if lease and lease > ARGV[2] then return end
redis.call('HSET', KEYS[2], 'lease', ARGV[6])
return {id, phase}
`;

const FINISH = `
if redis.call('HGET', KEYS[1], 'id') == ARGV[1] then
  redis.call('HDEL', KEYS[1], 'lease')
  if ARGV[2] ~= '' then redis.call('HSET', KEYS[1], ARGV[2], 1) end
end
`;

@Traced()
@Injectable()
export class ProviderCreditAlerts {
  constructor(
    private readonly cache: CacheClientService,
    private readonly prisma: PrismaService,
    private readonly recorder: ActivityRecorderService,
    private readonly config: ConfigService,
    private readonly logger: LoggerService,
    private readonly redis: RedisService,
  ) {}

  /** One alert across API and worker instances until an observed recovery. A cache outage
   * must not flood Sentry or hold up a balance read. */
  async reportLowBalance(row: IProviderBalance) {
    // A cached refusal is stronger evidence than a billing threshold. Reuse
    // the same claim as the submitting worker, including after a rolling deploy.
    if (
      row.status === 'out-of-credit' &&
      row.lastRefusalAt &&
      row.provider in names
    ) {
      await this.observe(row.provider as CreditProvider, 'confirmed');
    }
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
        Date.parse(row.lastRefusalAt) + ACTIVITY_DAYS * DAY,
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

  // Detached from submission, settlement and refund paths.
  refused(provider: CreditProvider) {
    return this.observe(provider, 'refused');
  }

  recovered(provider: CreditProvider) {
    return this.observe(provider, 'success');
  }

  llmFailure(provider: 'openai' | 'anthropic', error: unknown) {
    if (!error || typeof error !== 'object') return;
    const failure = error as {
      status?: number;
      code?: string;
      error?: { code?: string };
      message?: string;
    };
    if (
      failure.status === 402 ||
      (provider === 'openai' &&
        (failure.code ?? failure.error?.code) === 'insufficient_quota') ||
      (provider === 'anthropic' &&
        failure.status === 400 &&
        ANTHROPIC_LOW_CREDIT.test(failure.message ?? ''))
    )
      void this.refused(provider);
  }

  async sweep() {
    await Promise.all(
      (Object.keys(names) as CreditProvider[]).map((provider) =>
        this.observe(provider, 'sweep'),
      ),
    );
  }

  private async observe(
    provider: CreditProvider,
    event: 'refused' | 'success' | 'sweep' | 'confirmed',
  ) {
    try {
      if (!this.cache.isReady) {
        if (event === 'refused')
          this.logger.warn('Provider credit alert cache unavailable', {
            provider,
          });
        return;
      }
      const redis = this.cache.instance;
      const key = refusalKey(provider);
      const state = `${key}:alert`;
      if (event === 'success') {
        await redis.del(key, state);
        return;
      }
      const now = Date.now();
      const stamp = (time: number) =>
        JSON.stringify(new Date(time).toISOString());
      const claim = await redis.eval(
        CLAIM_PROVIDER_ALERT,
        2,
        key,
        state,
        event,
        stamp(now),
        DAY * ACTIVITY_DAYS,
        randomUUID(),
        stamp(now - DAY),
        stamp(now + 60000),
      );
      if (!Array.isArray(claim)) return;
      const [id, phase] = claim as [string, string];
      let sent = false;
      try {
        await this.notify(provider, id, phase);
        sent = true;
      } finally {
        await redis.eval(FINISH, 1, state, id, sent ? phase : '');
      }
    } catch {
      this.logger.warn('Provider credit alert could not be recorded', {
        provider,
      });
    }
  }

  private async notify(provider: CreditProvider, id: string, phase: string) {
    const name = names[provider];
    const title =
      phase === 'reminder'
        ? `${name} is still out of credit`
        : `${name} is out of credit`;
    const work =
      provider === 'twitter'
        ? 'Requests to X'
        : provider === 'apify'
          ? 'Collection jobs on Apify'
          : `Generations on ${name}`;
    const summary = `${work} are failing. Check the provider balance and add credit to resume.`;
    const appUrl =
      this.config.get('GENFEEDAI_APP_URL') || 'https://app.genfeed.ai';
    const html = buildSystemEmailHtml({
      appUrl,
      title,
      action: {
        label: 'View provider balances',
        url: new URL(APP_ROUTES.ADMIN.ECONOMICS.COSTS, appUrl).href,
      },
      bodyHtml: buildAlertEmailBody({
        area: 'Provider balances',
        headline: title,
        label: name,
        summary,
        tone: 'warning',
      }),
    });
    const key = `provider-credit/${provider}/${id}/${phase}`;
    // tenant-scope-ignore: platform operators only, never the submitting tenant's users.
    const operators = await this.prisma.user.findMany({
      where: operatorWhere,
      select: {
        id: true,
        email: true,
        lastUsedOrganizationId: true,
        members: {
          where: {
            isActive: true,
            isDeleted: false,
            organization: { isDeleted: false },
          },
          orderBy: { createdAt: 'asc' },
          select: { organizationId: true },
        },
      },
    });
    if (!operators.length) throw new Error('No platform operators');
    const commit = await this.prisma.$transaction(async (tx) => {
      const result = await this.recorder.dispatchInTransaction(tx, {
        organizationId: null,
        deduplicationKey: key,
        topic: 'operator.alerts',
        source: { type: 'provider_credit', id: provider },
        messages: operators.flatMap(({ email }) =>
          email
            ? [
                {
                  destination: email,
                  message: {
                    type: 'email' as const,
                    action: 'send_email' as const,
                    payload: { to: email, subject: title, html },
                  },
                },
              ]
            : [],
        ),
      });
      // The inbox trigger requires an active organization. Address just the
      // operator, once, in their current workspace or oldest active membership.
      for (const { id: userId, lastUsedOrganizationId, members } of operators) {
        const organizationId = (
          members.find((m) => m.organizationId === lastUsedOrganizationId) ??
          members[0]
        )?.organizationId;
        if (!organizationId) continue;
        const deduplicationKey = `${key}/${userId}`;
        await runWithTenantContext({ organizationId }, () =>
          writeNotificationOutbox(
            tx,
            {
              organizationId,
              deduplicationKey,
              eventKey: 'provider.credit.refused',
              sourceType: 'provider_credit',
              sourceId: provider,
              occurredAt: new Date(),
              payload: { failure: { title, summary, recovery: null } },
            },
            [
              {
                channel: 'in_app',
                topic: 'operator.alerts',
                provider: 'inbox',
                isDelivered: true,
                userId,
                idempotencyKey: deduplicationKey,
              },
            ],
          ),
        );
        result.inbox.push({ organizationId, userIds: [userId] });
      }
      return result;
    });
    await this.recorder.afterCommit(commit);
  }
}
