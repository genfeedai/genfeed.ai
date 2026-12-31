import { handleImageProviderFailure } from '@api/collections/images/services/image-generation-output-finalization.util';
import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import { createMockLogger } from '@libs/logger/logger.mock';
import { describe, expect, it } from 'vitest';

type Dependencies = Parameters<typeof handleImageProviderFailure>[0];
type Params = Parameters<typeof handleImageProviderFailure>[1];

describe('handleImageProviderFailure', () => {
  /** What the failure left behind for an image that was already submitted. */
  const fail = async (error: Error) => {
    const outcome: { isHeld: boolean; stored?: unknown } = { isHeld: false };
    const thrown = await handleImageProviderFailure(
      {
        claimOutputDisposition: async (
          _context: unknown,
          _id: unknown,
          disposition: { data: unknown },
        ) => {
          outcome.stored = disposition.data;
          return false;
        },
        loggerService: createMockLogger(),
        onSubmissionUncertain: () => {
          outcome.isHeld = true;
        },
      } as unknown as Dependencies,
      {
        context: { user: { id: 'user-1' } },
        error,
        ingredientId: 'image-1',
        label: 'fal image',
        shouldRetainFunding: true,
      } as unknown as Params,
    ).catch((caught: unknown) => caught);
    expect(thrown).toBe(error);
    return outcome;
  };

  it('fails an image fal refused for lack of credit instead of keeping its hold', async () => {
    expect(
      await fail(new FalOutOfCreditError({ isCustomerKey: false })),
    ).toEqual({
      isHeld: false,
      stored: {
        generationError:
          'Provider out of credit: fal reported insufficient credit for this request. This is not about your Genfeed credits. Try another model.',
        isGenerationFailureConfirmed: true,
      },
    });
  });

  it('keeps the hold while the outcome is unknown', async () => {
    expect(await fail(new Error('socket hang up'))).toEqual({ isHeld: true });
  });
});
