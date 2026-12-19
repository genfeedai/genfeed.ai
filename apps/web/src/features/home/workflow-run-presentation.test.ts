import type { IWorkflowExecution } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import messages from '../../../messages/en/common.json';
import { failureMessageKey } from './workflow-run-presentation';

describe('failureMessageKey', () => {
  it.each([
    ['DATA_SAVE_FAILED', /could not be saved/],
    ['MODEL_UNAVAILABLE', /model/i],
    ['PROVIDER_UNAVAILABLE', /provider/i],
    ['TIMEOUT', /provider/i],
  ])('gives %s a plain message that exists', (failureReason, copy) => {
    const key = failureMessageKey({
      failureReason,
    } as Pick<IWorkflowExecution, 'failure' | 'failureReason'>);
    const message = key
      .split('.')
      .reduce<unknown>(
        (node, part) => (node as Record<string, unknown>)[part],
        messages,
      );

    expect(message).toMatch(copy);
  });
});
