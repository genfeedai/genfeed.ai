import { handleImageProviderFailure } from '@api/collections/images/services/image-generation-output-finalization.util';
import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import { createMockLogger } from '@libs/logger/logger.mock';
import { describe, expect, it, vi } from 'vitest';

type Dependencies = Parameters<typeof handleImageProviderFailure>[0];
type Params = Parameters<typeof handleImageProviderFailure>[1];

describe('handleImageProviderFailure', () => {
  const fail = async (error: Error) => {
    const claimOutputDisposition = vi.fn().mockResolvedValue(false);
    const onSubmissionUncertain = vi.fn();
    await expect(
      handleImageProviderFailure(
        {
          claimOutputDisposition,
          loggerService: createMockLogger(),
          onSubmissionUncertain,
        } as unknown as Dependencies,
        {
          context: { user: { id: 'user-1' } },
          error,
          ingredientId: 'image-1',
          label: 'fal image',
          shouldRetainFunding: true,
        } as unknown as Params,
      ),
    ).rejects.toBe(error);
    return { claimOutputDisposition, onSubmissionUncertain };
  };

  it('fails an image fal refused for lack of credit instead of keeping its hold', async () => {
    const { claimOutputDisposition, onSubmissionUncertain } = await fail(
      new FalOutOfCreditError({ isCustomerKey: false }),
    );

    expect(onSubmissionUncertain).not.toHaveBeenCalled();
    expect(claimOutputDisposition).toHaveBeenCalledWith(
      expect.anything(),
      'image-1',
      expect.objectContaining({
        data: {
          generationError:
            'Provider out of credit: fal reported insufficient credit for this request.',
          isGenerationFailureConfirmed: true,
        },
      }),
    );
  });

  it('keeps the hold while the outcome is unknown', async () => {
    const { claimOutputDisposition, onSubmissionUncertain } = await fail(
      new Error('socket hang up'),
    );

    expect(onSubmissionUncertain).toHaveBeenCalledOnce();
    expect(claimOutputDisposition).not.toHaveBeenCalled();
  });
});
