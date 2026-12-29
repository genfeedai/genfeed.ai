import { HIGGSFIELD_API_BASE } from '@api/services/integrations/higgsfield/helpers/higgsfield.catalog';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@workers/config/config.service';
import { UnreadableEstimateError } from '@workers/services/estimate-sampling.util';

const HIGGSFIELD_ESTIMATE_CLIENT_OPTIONS = Symbol(
  'HIGGSFIELD_ESTIMATE_CLIENT_OPTIONS',
);

export interface HiggsfieldEstimateClientOptions {
  fetcher?: typeof fetch;
  sleep?: (milliseconds: number) => Promise<void>;
}

/** The key was refused, so no other endpoint can be estimated either. */
export class HiggsfieldEstimateCredentialsError extends Error {
  override readonly name = 'HiggsfieldEstimateCredentialsError';
}

const MAX_ATTEMPTS = 3;
const REQUEST_TIMEOUT_MS = 30_000;
const RETRY_DELAY_MS = 2_000;
const TRAILING_SLASHES_PATTERN = /\/+$/;

/**
 * Asks Higgsfield what a request would cost. `POST /estimate/<endpoint>` takes
 * the same body as a generation, starts nothing and bills nothing.
 */
@Injectable()
export class HiggsfieldEstimateClient {
  private readonly fetcher: typeof fetch;
  private readonly sleep: (milliseconds: number) => Promise<void>;

  constructor(
    private readonly config: ConfigService,
    @Optional()
    @Inject(HIGGSFIELD_ESTIMATE_CLIENT_OPTIONS)
    options?: HiggsfieldEstimateClientOptions,
  ) {
    this.fetcher = options?.fetcher ?? globalThis.fetch;
    this.sleep =
      options?.sleep ??
      ((milliseconds) =>
        new Promise((resolve) => setTimeout(resolve, milliseconds)));
  }

  /** Whether the platform has a key pair to ask with. */
  isConfigured(): boolean {
    return this.credentials() !== null;
  }

  /** The total in USD the provider states for this one request. */
  async estimate(
    endpoint: string,
    input: Record<string, unknown>,
  ): Promise<number> {
    const credentials = this.credentials();
    if (!credentials) throw new HiggsfieldEstimateCredentialsError();
    const base = String(
      this.config.get('HIGGSFIELD_API_BASE_URL') || HIGGSFIELD_API_BASE,
    ).replace(TRAILING_SLASHES_PATTERN, '');

    for (let attempt = 1; ; attempt++) {
      const response = await this.send(
        `${base}/estimate/${endpoint}`,
        credentials,
        input,
      );
      if (response?.ok)
        return this.readTotal(await response.json().catch(() => null));
      const status = response?.status ?? 0;
      if (status === 401 || status === 403)
        throw new HiggsfieldEstimateCredentialsError();
      const isRetryable = status === 0 || status === 429 || status >= 500;
      if (!isRetryable)
        throw new UnreadableEstimateError(
          status === 404
            ? 'estimate_not_available'
            : 'estimate_request_rejected',
        );
      if (attempt >= MAX_ATTEMPTS)
        throw new UnreadableEstimateError('estimate_request_failed');
      await this.sleep(RETRY_DELAY_MS * attempt);
    }
  }

  /** Null when the provider did not answer, which is retried like a 5xx. */
  private async send(
    url: string,
    credentials: string,
    input: Record<string, unknown>,
  ): Promise<Response | null> {
    try {
      return await this.fetcher(url, {
        body: JSON.stringify(input),
        headers: {
          Authorization: `Key ${credentials}`,
          'Content-Type': 'application/json',
        },
        method: 'POST',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      return null;
    }
  }

  private credentials(): string | null {
    const key = this.config.get('HIGGSFIELD_API_KEY');
    const secret = this.config.get('HIGGSFIELD_API_SECRET');
    return key && secret ? `${key}:${secret}` : null;
  }

  private readTotal(body: unknown): number {
    const usd = isRecord(body) ? Number(body.usd) : Number.NaN;
    if (!Number.isFinite(usd) || usd <= 0)
      throw new UnreadableEstimateError('estimate_total_unreadable');
    return usd;
  }
}
