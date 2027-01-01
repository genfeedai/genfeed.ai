import type { ProviderBalanceFailure } from '@libs/logger/sentry-error-reporter';
import { HttpException, HttpStatus } from '@nestjs/common';
import { z } from 'zod';

/**
 * fal refused a submission because the account behind the key has no credit.
 * No job was created, so nothing will finish and nothing can be billed.
 *
 * The response names the refusal without fal's own text, which carries its
 * billing address. A customer's own key is their account to top up: that is a
 * client error, and it never reaches our Sentry.
 */
export class FalOutOfCreditError extends HttpException {
  /** Set when our own fal account is empty, so Sentry reports one issue. */
  readonly providerBalance?: ProviderBalanceFailure;

  constructor(options: { isCustomerKey: boolean }) {
    const body = options.isCustomerKey
      ? {
          detail:
            'Add credit to the fal account connected to Genfeed, then try again.',
          title: 'Your fal account is out of credit',
        }
      : {
          detail:
            'fal reported insufficient credit for this request. This is not about your Genfeed credits. Try another model.',
          title: 'Provider out of credit',
        };
    super(
      body,
      options.isCustomerKey ? HttpStatus.BAD_REQUEST : HttpStatus.BAD_GATEWAY,
    );
    this.name = FalOutOfCreditError.name;
    this.message = `${body.title}: ${body.detail}`;
    if (!options.isCustomerKey)
      this.providerBalance = {
        failure: 'insufficient-credit',
        provider: 'fal',
      };
  }
}

const EXHAUSTED_BALANCE = /\bexhausted balance\b/i;

const refusalBody = z.object({ detail: z.string() });
/** The REST calls fail with an axios error, fal's own client with `ApiError`. */
const refusalSchema = z.union([
  z.object({
    response: z.object({ data: refusalBody, status: z.literal(403) }),
  }),
  z.object({ body: refusalBody, status: z.literal(403) }),
]);

/** fal answers 403 for many reasons; only its balance message means no credit. */
export function isFalExhaustedBalance(error: unknown): boolean {
  const parsed = refusalSchema.safeParse(error);
  if (!parsed.success) return false;
  const { detail } =
    'response' in parsed.data ? parsed.data.response.data : parsed.data.body;
  return EXHAUSTED_BALANCE.test(detail);
}
