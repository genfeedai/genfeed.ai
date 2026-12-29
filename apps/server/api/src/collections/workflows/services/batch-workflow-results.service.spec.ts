import { resolveBatchStatus } from '@api/collections/workflows/services/batch-workflow-results.service';
import { describe, expect, it } from 'vitest';

describe('resolveBatchStatus', () => {
  it.each([
    [
      'is running while an item still renders',
      'COMPLETED',
      ['completed', 'running'],
      'RUNNING',
    ],
    [
      'is running for a batch once wrongly marked failed',
      'FAILED',
      ['running'],
      'RUNNING',
    ],
    [
      'is completed when an item was made',
      'FAILED',
      ['completed'],
      'COMPLETED',
    ],
    [
      'is completed when only some items failed',
      'COMPLETED',
      ['completed', 'failed'],
      'COMPLETED',
    ],
    [
      'is failed when no item was made',
      'COMPLETED',
      ['failed', 'failed'],
      'FAILED',
    ],
    [
      'keeps waiting for items that did not start',
      'RUNNING',
      ['completed', 'pending'],
      'RUNNING',
    ],
    ['stays cancelled', 'CANCELLED', ['completed', 'failed'], 'CANCELLED'],
  ] as const)('%s', (_name, parentStatus, statuses, expected) => {
    expect(
      resolveBatchStatus(
        parentStatus,
        statuses.map((status) => ({ status })),
      ),
    ).toBe(expected);
  });
});
