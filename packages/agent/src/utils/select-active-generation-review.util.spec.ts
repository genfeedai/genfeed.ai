import type {
  AgentThreadUiActionState,
  AgentUiAction,
} from '@genfeedai/agent/models/agent-chat.model';
import { describe, expect, it } from 'vitest';
import { selectActiveGenerationReviewId } from './select-active-generation-review.util';

function card(id: string, data?: Record<string, unknown>): AgentUiAction {
  return {
    data,
    generationType: 'image',
    id,
    title: 'Generate image',
    type: 'generation_action_card',
  };
}

function messageWith(...uiActions: AgentUiAction[]) {
  return { kind: 'assistant-message', message: { metadata: { uiActions } } };
}

function runOf(action: string, sourceId: string): AgentThreadUiActionState {
  return {
    action,
    runId: `exec-${action}`,
    sequence: 1,
    sourceId,
    status: 'pending',
    updatedAt: '2026-12-06T10:00:00.000Z',
  } as AgentThreadUiActionState;
}

describe('selectActiveGenerationReviewId', () => {
  it('picks the latest generation card nothing has acted on', () => {
    expect(
      selectActiveGenerationReviewId({
        pendingUiActions: [],
        timeline: [messageWith(card('first')), messageWith(card('second'))],
        uiActionStates: undefined,
      }),
    ).toBe('second');
  });

  it('prefers a live pending card over the saved ones', () => {
    expect(
      selectActiveGenerationReviewId({
        pendingUiActions: [card('live')],
        timeline: [messageWith(card('saved'))],
        uiActionStates: undefined,
      }),
    ).toBe('live');
  });

  it('is null when there is no generation card', () => {
    expect(
      selectActiveGenerationReviewId({
        pendingUiActions: [],
        timeline: [{ kind: 'user-message' }, messageWith()],
        uiActionStates: undefined,
      }),
    ).toBeNull();
  });

  it('is null once the latest review was generated or declined', () => {
    for (const action of ['confirm_generate_media', 'decline_generate_media']) {
      expect(
        selectActiveGenerationReviewId({
          pendingUiActions: [],
          timeline: [messageWith(card('latest'))],
          uiActionStates: { [`${action}:latest`]: runOf(action, 'latest') },
        }),
      ).toBeNull();
    }
  });

  it('is null when the saved decision says the review is settled', () => {
    expect(
      selectActiveGenerationReviewId({
        pendingUiActions: [],
        timeline: [messageWith(card('latest', { decision: 'declined' }))],
        uiActionStates: undefined,
      }),
    ).toBeNull();
  });

  it('does not bring an older review back when the latest one is settled', () => {
    expect(
      selectActiveGenerationReviewId({
        pendingUiActions: [],
        timeline: [messageWith(card('older')), messageWith(card('latest'))],
        uiActionStates: {
          'confirm_generate_media:latest': runOf(
            'confirm_generate_media',
            'latest',
          ),
        },
      }),
    ).toBeNull();
  });
});
