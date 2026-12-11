import { describe, expect, it } from 'vitest';
import type {
  EvalStructuredRequest,
  EvalStructuredResponse,
} from '../contracts';
import { createStubDispatcher } from '../dispatchers/stub';
import { SpendLedger } from '../spend';
import { createEvaluationsCompletionBridge } from './production-evaluation-bridge';

describe('production evaluation calibration bridge', () => {
  it('preserves free text and persuasion for the production parser and meters the call', async () => {
    const raw =
      '```json\n{"overallScore":90,"scores":{"persuasion":{"overall":80}}}\n```';
    const ledger = new SpendLedger(100);
    const dispatcher = {
      ...createStubDispatcher(),
      async completeStructured<T>(
        request: EvalStructuredRequest<T>,
      ): Promise<EvalStructuredResponse<T>> {
        expect(request.decoding).toBe('text');
        return {
          value: request.schema.parse(raw),
          modelVersion: 'served-version',
          provider: 'fixture',
          finishReason: 'stop',
          latencyMs: 1,
          usage: { promptTokens: 10, completionTokens: 20, costUsd: 0.001 },
        };
      },
    };
    const bridge = createEvaluationsCompletionBridge({
      dispatcher,
      ledger,
      seed: 1,
    });
    bridge.activeModel = 'anthropic/claude-sonnet-5';
    bridge.activeRowId = 'row';
    expect(
      await bridge.generateTextCompletionSync('ignored', {
        prompt: 'The exact production prompt',
        system_prompt: 'Production system',
        max_tokens: 2000,
        temperature: 0.1,
      }),
    ).toBe(raw);
    expect(ledger.calls[0]).toMatchObject({
      modelVersion: 'served-version',
      isFailed: false,
      costUsd: 0.001,
      settings: { decoding: 'text', maxTokens: 2000 },
    });
  });
  it('refuses calls outside an active row and model', async () => {
    const bridge = createEvaluationsCompletionBridge({
      dispatcher: createStubDispatcher(),
      ledger: new SpendLedger(100),
      seed: 1,
    });
    await expect(
      bridge.generateTextCompletionSync('ignored', { prompt: 'text' }),
    ).rejects.toThrow('active model');
  });
});
