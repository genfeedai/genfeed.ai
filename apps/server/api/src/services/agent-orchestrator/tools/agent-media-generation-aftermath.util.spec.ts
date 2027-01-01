import { PersistedVideoGenerationException } from '@api/helpers/exceptions/persisted-video-generation/persisted-video-generation.exception';
import { describeVideoGenerationFailure } from '@api/services/agent-orchestrator/tools/agent-media-generation-aftermath.util';
import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import { Status } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';

describe('describeVideoGenerationFailure', () => {
  const refusal = new FalOutOfCreditError({ isCustomerKey: false });

  it('says a refused job will not finish', () => {
    expect(
      describeVideoGenerationFailure(
        PersistedVideoGenerationException.from(refusal, ['video-1'], true),
      ),
    ).toEqual({
      assetId: 'video-1',
      error:
        'Provider out of credit: fal reported insufficient credit for this request. This is not about your Genfeed credits. Try another model. The video job video-1 failed and will not finish.',
      status: Status.FAILED,
    });
  });

  it('keeps the warning while the outcome is unknown', () => {
    const failure = describeVideoGenerationFailure(
      PersistedVideoGenerationException.from(new Error('socket hang up'), [
        'video-1',
      ]),
    );

    expect(failure.error).toContain('may still finish');
    expect(failure.status).toBe(Status.PROCESSING);
  });
});
