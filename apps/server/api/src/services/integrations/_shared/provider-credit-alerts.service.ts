import { randomUUID } from 'node:crypto';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { writeNotificationOutbox } from '@api/services/activity-recording/notification-outbox.writer';
import { listOperatorRecipients } from '@api/services/activity-recording/operator-recipients.util';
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
import {
  CREDIT_PROVIDER_NAMES,
  type CreditProvider,
  type ProviderCreditReporter,
} from './provider-credit-reporter';

const ANTHROPIC_LOW_CREDIT = /credit balance is too low/i;
const DAY = 86_400_000;

// Remove active evidence on the first successful request. Retain the delivery
// claim for six quiet hours because cheaper requests can still succeed while
// expensive ones are refused. Later successes must never extend this window.
const RECOVERY_MS = 6 * 60 * 60 * 1000;
const CLAIM_PROVIDER_ALERT = `
local marker = redis.call('GET', KEYS[1])
local since, latest
if marker then
  local value = cjson.decode(marker)
  if type(value) == 'string' then
    since, latest = value, value
  else
    since, latest = value.since or value.latest, value.latest
  end
end
if ARGV[1] == 'success' then
  if latest and ARGV[8] ~= '' and latest >= ARGV[8] then return end
  if redis.call('DEL', KEYS[1]) == 1 then
    redis.call('PEXPIRE', KEYS[2], ARGV[7])
  end
  return
end
local id = redis.call('HGET', KEYS[2], 'id')
local opened = redis.call('HGET', KEYS[2], 'opened')
if ARGV[1] == 'refused' then
  since = since or ARGV[2]
  redis.call('SET', KEYS[1], cjson.encode({since=since, latest=ARGV[2]}), 'PX', ARGV[3])
elseif not marker then
  return
end
if not id then
  if ARGV[1] == 'sweep' then return end
  id = ARGV[4]
  opened = since or ARGV[2]
  redis.call('HSET', KEYS[2], 'id', id, 'opened', opened)
end
redis.call('PEXPIRE', KEYS[2], ARGV[3])
local phase = 'first'
if redis.call('HEXISTS', KEYS[2], 'first') == 1 then
  if opened > ARGV[5] or redis.call('HEXISTS', KEYS[2], 'reminder') == 1 then return end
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
export class ProviderCreditAlerts implements ProviderCreditReporter {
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
      row.provider in CREDIT_PROVIDER_NAMES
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

  // A deferred stream result can only clear refusals older than its request.
  recovered(provider: CreditProvider, startedAt?: number) {
    return this.observe(provider, 'success', startedAt);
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
      (Object.keys(CREDIT_PROVIDER_NAMES) as CreditProvider[]).map((provider) =>
        this.observe(provider, 'sweep'),
      ),
    );
  }

  private async observe(
    provider: CreditProvider,
    event: 'refused' | 'success' | 'sweep' | 'confirmed',
    startedAt?: number,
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
      const now = Date.now();
      const stamp = (time: number) => new Date(time).toISOString();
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
        RECOVERY_MS,
        startedAt === undefined ? '' : stamp(startedAt),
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
    const name = CREDIT_PROVIDER_NAMES[provider];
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
    const operators = await listOperatorRecipients(this.prisma);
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
