import { toWorkflowFailureReason } from '@api/collections/workflows/utils/workflow-failure-reason.util';
import { describe, expect, it } from 'vitest';

describe('toWorkflowFailureReason', () => {
  it('drops the failed graph step name', () => {
    expect(
      toWorkflowFailureReason(
        'Nodes failed: prepare-source: Audio extraction job 7 failed: Source video is unreadable',
      ),
    ).toBe('Audio extraction job 7 failed: Source video is unreadable');
  });

  it('keeps a message that is not a graph failure', () => {
    expect(toWorkflowFailureReason('Highlights unavailable')).toBe(
      'Highlights unavailable',
    );
  });
});
