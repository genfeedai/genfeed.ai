import { traced } from '@libs/tracing/traced';
import type { HttpService } from '@nestjs/axios';
import { firstValueFrom, timeout } from 'rxjs';
import { z } from 'zod';

const READ_TIMEOUT_MS = 2500;
export const ACTIVITY_DAYS = 30;

export function refusalKey(provider: string) {
  return `platform:provider:${provider}:last-credit-refusal`;
}

export type RefusalMarker = string | { since: string; latest: string };

/** Older workers only recorded the last refusal. */
export function readRefusalMarker(marker: RefusalMarker | null | undefined) {
  return typeof marker === 'string'
    ? { since: marker, latest: marker }
    : marker;
}

// Stateless and uncached. The caller owns the credential and any cache scope.
export const readBilling = traced(
  'readBilling',
  async <T>(
    http: HttpService,
    url: string,
    headers: Record<string, string>,
    schema: z.ZodType<T>,
  ): Promise<T> => {
    const { data } = await firstValueFrom(
      http
        .get<unknown>(url, {
          headers,
          maxRedirects: 0,
          timeout: READ_TIMEOUT_MS,
          maxContentLength: 1_000_000,
        })
        .pipe(timeout(READ_TIMEOUT_MS)),
    );
    return schema.parse(data);
  },
);

const falBilling = z.object({
  credits: z.object({
    current_balance: z.number(),
    currency: z.enum(['USD', 'usd']).default('USD'),
  }),
});

export const readFalBalance = traced(
  'readFalBalance',
  async (http: HttpService, apiKey: string) => {
    const { credits } = await readBilling(
      http,
      'https://api.fal.ai/v1/account/billing?expand=credits',
      { Authorization: `Key ${apiKey}` },
      falBilling,
    );
    return { balance: credits.current_balance, unit: 'USD' as const };
  },
);
