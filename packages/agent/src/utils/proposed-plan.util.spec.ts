import type { AgentProposedPlan } from '@genfeedai/agent/models/agent-chat.model';
import {
  getProposedPlanSummary,
  isProposedPlanAwaitingApproval,
} from '@genfeedai/agent/utils/proposed-plan.util';
import { describe, expect, it } from 'vitest';

function makePlan(overrides: Partial<AgentProposedPlan>): AgentProposedPlan {
  return {
    createdAt: '2026-12-13T10:00:00.000Z',
    id: 'plan-1',
    status: 'awaiting_approval',
    updatedAt: '2026-12-13T10:00:00.000Z',
    ...overrides,
  };
}

describe('getProposedPlanSummary', () => {
  it('prefers the explanation', () => {
    expect(
      getProposedPlanSummary(
        makePlan({
          content: '1. Draft',
          explanation: '  Schedule one post today  ',
          steps: [{ step: 'Draft' }],
        }),
      ),
    ).toBe('Schedule one post today');
  });

  it('falls back to the first readable step', () => {
    expect(
      getProposedPlanSummary(
        makePlan({ steps: [{ step: '   ' }, { step: 'Pick the slot' }] }),
      ),
    ).toBe('Pick the slot');
  });

  it('reads the first line of the text without its markdown markers', () => {
    expect(
      getProposedPlanSummary(
        makePlan({ content: '\n## **Publish at 20:40**\n- Then review' }),
      ),
    ).toBe('Publish at 20:40');
    expect(getProposedPlanSummary(makePlan({ content: '- [x] 3) Ship' }))).toBe(
      '[x] 3) Ship',
    );
    expect(getProposedPlanSummary(makePlan({ content: '20:40 post' }))).toBe(
      '20:40 post',
    );
  });

  it('is empty for an empty plan', () => {
    expect(getProposedPlanSummary(makePlan({ content: ' \n ' }))).toBe('');
  });
});

describe('isProposedPlanAwaitingApproval', () => {
  it('waits on a review unless the plan is settled', () => {
    expect(isProposedPlanAwaitingApproval(makePlan({}))).toBe(true);
    expect(
      isProposedPlanAwaitingApproval(makePlan({ status: undefined })),
    ).toBe(true);
    expect(
      isProposedPlanAwaitingApproval(makePlan({ status: 'approved' })),
    ).toBe(false);
    expect(isProposedPlanAwaitingApproval(null)).toBe(false);
  });
});
