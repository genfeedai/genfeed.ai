import { z } from 'zod';
import type { EvalMessage } from '../contracts';
import { MeteredCallError, meteredCall, sha256Digest } from '../provenance';
import { SpendCapExceededError } from '../spend';
import { EVALUATIONS_JUDGE_SCHEMA_NAME } from './contracts';
import type {
  EvaluationsCompletionBridge,
  EvaluationsScorerOptions,
} from './types';

export function createEvaluationsCompletionBridge(
  options: EvaluationsScorerOptions,
): EvaluationsCompletionBridge {
  const bridge: EvaluationsCompletionBridge = {
    activeModel: null,
    activeRowId: null,
    async generateTextCompletionSync(_modelIdentifier, input) {
      if (Array.isArray(input.messages)) {
        throw new Error('unsupported evaluations input shape');
      }
      if (typeof input.prompt !== 'string') {
        throw new Error('evaluations input has no string prompt');
      }
      const model = bridge.activeModel;
      if (model === null) {
        throw new Error('evaluations bridge has no active model');
      }
      const rowId = bridge.activeRowId;
      if (rowId === null) {
        throw new Error('evaluations bridge has no active row');
      }

      const systemText = [input.system_prompt, input.system_instruction].find(
        (value): value is string =>
          typeof value === 'string' && value.trim() !== '',
      );
      const messages: EvalMessage[] = [];
      if (systemText !== undefined) {
        messages.push({ content: systemText, role: 'system' });
      }
      messages.push({ content: input.prompt, role: 'user' });

      try {
        const { provenance, response } = await meteredCall(
          {
            dispatcher: options.dispatcher,
            ledger: options.ledger,
            rowId,
            rubricDigest: sha256Digest(systemText ?? ''),
            rubricVersion: 'evaluations@database-templates',
          },
          {
            maxTokens:
              typeof input.max_tokens === 'number' &&
              Number.isInteger(input.max_tokens) &&
              input.max_tokens > 0
                ? input.max_tokens
                : 1024,
            messages,
            model,
            role: 'judge',
            schema: z.string(),
            decoding: 'text',
            schemaName: EVALUATIONS_JUDGE_SCHEMA_NAME,
            seed: options.seed,
            temperature:
              typeof input.temperature === 'number' &&
              Number.isFinite(input.temperature)
                ? input.temperature
                : 0.1,
          },
        );
        bridge.lastCallId = provenance.callId;
        return response.value;
      } catch (error: unknown) {
        if (error instanceof MeteredCallError) {
          bridge.lastCallId = error.provenance.callId;
        }
        if (error instanceof SpendCapExceededError) {
          bridge.lastFatal = error;
        }
        throw error;
      }
    },
    lastCallId: null,
    lastFatal: null,
    reset() {
      bridge.lastCallId = null;
      bridge.lastFatal = null;
    },
  };
  return bridge;
}
