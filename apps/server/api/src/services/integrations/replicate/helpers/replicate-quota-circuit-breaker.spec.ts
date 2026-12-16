import {
  ReplicateProviderError,
  toReplicateProviderError,
} from '@api/services/integrations/replicate/errors/replicate-provider.error';
import { ReplicateQuotaCircuitBreaker } from '@api/services/integrations/replicate/helpers/replicate-quota-circuit-breaker';
import { AgentFailureReason } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';

describe('ReplicateQuotaCircuitBreaker', () => {
  it('opens on 402 insufficient credit and short-circuits until cooldown expires', () => {
    const breaker = new ReplicateQuotaCircuitBreaker({
      insufficientCreditCooldownMs: 30_000,
    });
    const error = toReplicateProviderError({
      message: 'Payment required',
      response: { status: 402 },
    });

    breaker.recordFailure(error, 1_000);

    const blocked = breaker.check(5_000);
    expect(blocked).toBeInstanceOf(ReplicateProviderError);
    expect(blocked).toMatchObject({
      circuitBroken: true,
      isRetryable: false,
      reason: AgentFailureReason.INSUFFICIENT_CREDITS,
      retryAfterMs: 26_000,
      statusCode: 402,
    });

    expect(breaker.check(31_000)).toBeNull();
  });

  it('opens on 429 rate-limit honoring Retry-After capped at maxCooldownMs', () => {
    const breaker = new ReplicateQuotaCircuitBreaker({
      maxCooldownMs: 20_000,
      rateLimitCooldownMs: 10_000,
    });
    const error = toReplicateProviderError({
      message: 'Too many requests',
      response: {
        headers: { 'retry-after': '45' },
        status: 429,
      },
    });

    breaker.recordFailure(error, 10_000);

    const blocked = breaker.check(15_000);
    expect(blocked).toMatchObject({
      circuitBroken: true,
      isRetryable: true,
      reason: AgentFailureReason.RATE_LIMITED,
      retryAfterMs: 15_000,
      statusCode: 429,
    });

    expect(breaker.check(30_000)).toBeNull();
  });

  it('ignores non-quota errors and resets on success', () => {
    const breaker = new ReplicateQuotaCircuitBreaker();
    breaker.recordFailure(
      toReplicateProviderError({
        message: 'Not found',
        response: { status: 404 },
      }),
      1_000,
    );
    expect(breaker.check(1_500)).toBeNull();

    breaker.recordFailure(
      toReplicateProviderError({
        message: 'Insufficient credit',
        response: { status: 402 },
      }),
      2_000,
    );
    expect(breaker.check(2_500)).not.toBeNull();

    breaker.recordSuccess();
    expect(breaker.check(2_600)).toBeNull();
  });
});
