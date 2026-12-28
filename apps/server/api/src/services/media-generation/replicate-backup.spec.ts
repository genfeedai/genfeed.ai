import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import {
  replicateBackupRequest,
  runFalWithReplicateBackup,
} from '@api/services/media-generation/replicate-backup';
import { createMockLogger } from '@libs/logger/logger.mock';
import { describe, expect, it, vi } from 'vitest';

const WEIGHTS = 'https://files.example/mika.safetensors';
const portrait = { height: 1024, width: 576 };

function setup() {
  const runModel = vi.fn().mockResolvedValue('prediction-1');
  const getPrediction = vi.fn().mockResolvedValue({
    output: ['https://replicate.example/out.png'],
    status: 'succeeded',
  });
  const run = (falRun: () => Promise<{ url: string }>, input = {}) =>
    runFalWithReplicateBackup(
      {
        logger: createMockLogger(),
        replicate: { getPrediction, runModel } as unknown as ReplicateService,
      },
      {
        endpoint: 'fal-ai/flux/dev',
        input: { image_size: portrait, prompt: 'a lighthouse', ...input },
      },
      falRun,
    );
  return { run, runModel };
}

describe('replicateBackupRequest', () => {
  it('asks for the same LoRA picture in the same shape', () => {
    expect(
      replicateBackupRequest({
        endpoint: 'fal-ai/flux-lora',
        input: {
          image_size: { height: 1024, width: 819 },
          loras: [{ path: WEIGHTS, scale: 0.8 }],
          prompt: 'mika',
        },
      }),
    ).toMatchObject({
      input: {
        aspect_ratio: '4:5',
        go_fast: false,
        lora_scale: 0.8,
        lora_weights: WEIGHTS,
        prompt: 'mika',
      },
      model: 'black-forest-labs/flux-dev-lora',
    });
  });

  it.each([
    [
      'a shape Replicate does not list',
      { image_size: { height: 1, width: 5 } },
    ],
    [
      'weights Replicate would read as another model',
      { image_size: portrait, loras: [{ path: 'owner/name', scale: 1 }] },
    ],
    [
      'two sets of weights',
      { image_size: portrait, loras: [{ path: WEIGHTS }, { path: WEIGHTS }] },
    ],
  ])('declines %s', (_label, input) => {
    expect(
      replicateBackupRequest({ endpoint: 'fal-ai/flux-lora', input }),
    ).toBeNull();
  });
});

describe('runFalWithReplicateBackup', () => {
  it('keeps the fal output when fal accepts the request', async () => {
    const { run, runModel } = setup();

    await expect(
      run(async () => ({ url: 'https://fal.example/out.png' })),
    ).resolves.toBe('https://fal.example/out.png');
    expect(runModel).not.toHaveBeenCalled();
  });

  it('makes the picture on Replicate when our fal account is empty', async () => {
    const { run } = setup();

    await expect(
      run(async () => {
        throw new FalOutOfCreditError({ isCustomerKey: false });
      }),
    ).resolves.toBe('https://replicate.example/out.png');
  });

  it.each([
    ['another failure', new Error('fal timed out')],
    [
      "a customer's own empty account",
      new FalOutOfCreditError({ isCustomerKey: true }),
    ],
  ])('does not pay Replicate for %s', async (_label, failure) => {
    const { run, runModel } = setup();

    await expect(
      run(async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(runModel).not.toHaveBeenCalled();
  });

  it('reports the refusal when Replicate cannot make the same picture', async () => {
    const { run, runModel } = setup();
    const refusal = new FalOutOfCreditError({ isCustomerKey: false });

    await expect(
      run(
        async () => {
          throw refusal;
        },
        { image_size: { height: 1, width: 5 } },
      ),
    ).rejects.toBe(refusal);
    expect(runModel).not.toHaveBeenCalled();
  });
});
