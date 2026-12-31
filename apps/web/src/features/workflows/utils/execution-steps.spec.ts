import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';
import {
  getElapsedMs,
  getExecutionStepLabel,
  getStepIdLabel,
  sortExecutionSteps,
} from './execution-steps';

describe('getExecutionStepLabel', () => {
  it.each([
    [
      'landscape',
      'aiAvatarVideo',
      { title: 'Landscape', typeLabel: 'AI Avatar Video' },
    ],
    [
      'landscapeMaster',
      'workflow.collect-output',
      { title: 'Landscape Master', typeLabel: 'Collect Output' },
    ],
    ['draw__2__draw', 'imageGen', { title: 'Draw 2', typeLabel: 'Image Gen' }],
    [
      'animate__12__direct',
      'promptConstructor',
      { title: 'Animate 12: Direct', typeLabel: 'Prompt Constructor' },
    ],
    [
      'read__read',
      'textToSpeech',
      { title: 'Read', typeLabel: 'Text To Speech' },
    ],
    ['node-1', 'textToSpeech', { title: 'Text To Speech', typeLabel: null }],
    [
      'textToSpeech',
      'textToSpeech',
      { title: 'Text To Speech', typeLabel: null },
    ],
  ])('names %s (%s)', (nodeId, nodeType, expected) => {
    expect(getExecutionStepLabel({ nodeId, nodeType })).toEqual(expected);
  });

  it('does not present a generated id as a name', () => {
    expect(getStepIdLabel('node-7f3a')).toBeNull();
  });
});

describe('sortExecutionSteps', () => {
  it('orders by start time and puts steps that never started last', () => {
    const step = (nodeId: string, startedAt?: string) => ({
      nodeId,
      nodeType: 'prompt',
      startedAt,
      status: WorkflowExecutionStatus.COMPLETED,
    });
    expect(
      sortExecutionSteps([
        step('waiting'),
        step('second', '2026-08-19T09:02:00.000Z'),
        step('first', '2026-08-19T09:01:00.000Z'),
      ]).map(({ nodeId }) => nodeId),
    ).toEqual(['first', 'second', 'waiting']);
  });
});

describe('getElapsedMs', () => {
  it('is unknown until the step has finished', () => {
    expect(getElapsedMs('2026-08-19T09:01:00.000Z')).toBeUndefined();
    expect(
      getElapsedMs('2026-08-19T09:01:00.000Z', '2026-08-19T09:01:05.000Z'),
    ).toBe(5000);
  });
});
