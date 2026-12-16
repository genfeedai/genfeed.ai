import {
  isReplicateQuotaError,
  ReplicateProviderError,
} from '@api/services/integrations/replicate/errors/replicate-provider.error';
import { AgentFailureReason } from '@genfeedai/contracts';
import type { LoggerService } from '@libs/logger/logger.service';

const DEFAULT_INSUFFICIENT_CREDIT_COOLDOWN_MS = 60_000;
const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 15_000;
const MAX_COOLDOWN_MS = 60_000;

interface CircuitState {
  openUntilMs: number;
  reason: AgentFailureReason;
  statusCode?: number;
}

/**
 * In-memory cooldown circuit breaker for platform Replicate quota/throttle
 * refusals (402 insufficient credit, 429 rate-limit/low credit). Short-circuits
 * subsequent platform requests during the cooldown so the API stops hammering
 * Replicate and firing repeated unhandled alerts.
 */
export class ReplicateQuotaCircuitBreaker {
  private state: CircuitState | null = null;

  constructor(
    private readonly options: {
      insufficientCreditCooldownMs?: number;
      maxCooldownMs?: number;
      rateLimitCooldownMs?: number;
    } = {},
  ) {}

  check(nowMs: number = Date.now()): ReplicateProviderError | null {
    if (!this.state) {
      return null;
    }
    if (nowMs >= this.state.openUntilMs) {
      this.state = null;
      return null;
    }
    const remainingMs = this.state.openUntilMs - nowMs;
    const isInsufficientCredit =
      this.state.reason === AgentFailureReason.INSUFFICIENT_CREDITS;
    return new ReplicateProviderError(
      this.state.reason,
      isInsufficientCredit
        ? 'Replicate platform requests are temporarily paused due to insufficient credit.'
        : 'Replicate platform requests are temporarily paused due to rate limiting.',
      {
        circuitBroken: true,
        isRetryable: !isInsufficientCredit,
        retryAfterMs: remainingMs,
        statusCode: this.state.statusCode,
      },
    );
  }

  recordFailure(error: unknown, nowMs: number = Date.now()): void {
    if (!isReplicateQuotaError(error) || error.circuitBroken) {
      return;
    }
    const maxCooldown = this.options.maxCooldownMs ?? MAX_COOLDOWN_MS;
    const baseCooldown =
      error.reason === AgentFailureReason.INSUFFICIENT_CREDITS
        ? (this.options.insufficientCreditCooldownMs ??
          DEFAULT_INSUFFICIENT_CREDIT_COOLDOWN_MS)
        : (error.retryAfterMs ??
          this.options.rateLimitCooldownMs ??
          DEFAULT_RATE_LIMIT_COOLDOWN_MS);
    const cooldownMs = Math.min(Math.max(baseCooldown, 1), maxCooldown);
    this.state = {
      openUntilMs: nowMs + cooldownMs,
      reason: error.reason,
      statusCode: error.statusCode,
    };
  }

  assertClosed(
    logger: Pick<LoggerService, 'warn'>,
    context: string,
    nowMs: number = Date.now(),
  ): void {
    const openError = this.check(nowMs);
    if (!openError) {
      return;
    }
    logger.warn(`${context} skipped: Replicate quota circuit breaker open`, {
      reason: openError.reason,
      retryAfterMs: openError.retryAfterMs,
      statusCode: openError.statusCode,
    });
    throw openError;
  }

  handleError(
    error: Error,
    isPlatformKey: boolean,
    logger: Pick<LoggerService, 'error'>,
    context: string,
  ): Error {
    if (error instanceof ReplicateProviderError && error.circuitBroken) {
      return error;
    }
    if (isPlatformKey) {
      this.recordFailure(error);
    }
    logger.error(`${context} failed`, error);
    return error;
  }

  recordSuccess(): void {
    this.state = null;
  }
}
