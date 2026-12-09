import type { AgentInputRequest } from '@genfeedai/agent/models/agent-chat.model';
import {
  buildPendingInputSubmission,
  derivePendingInputProgress,
  normalizeInputRequestQuestions,
  resolveOptionShortcutDigit,
} from '@genfeedai/agent/utils/pending-input-request.util';
import { describe, expect, it } from 'vitest';

function makeBaseRequest(
  overrides: Partial<AgentInputRequest> = {},
): AgentInputRequest {
  return {
    allowFreeText: true,
    inputRequestId: 'req-1',
    options: [
      { description: 'Fastest option', id: 'a', label: 'Option A' },
      { description: 'Detailed option', id: 'b', label: 'Option B' },
    ],
    prompt: 'Pick one option',
    threadId: 'thread-1',
    title: 'Choice',
    ...overrides,
  };
}

describe('pending-input-request.util', () => {
  it('normalizes a flat request and supports more than 5 options', () => {
    const options = Array.from({ length: 7 }, (_, index) => ({
      id: `opt-${index + 1}`,
      label: `Choice ${index + 1}`,
    }));
    const questions = normalizeInputRequestQuestions(
      makeBaseRequest({ options }),
      ['opt-2'],
    );

    expect(questions).toHaveLength(1);
    expect(questions[0]?.options.map((option) => option.id)).toEqual([
      'opt-1',
      'opt-3',
      'opt-4',
      'opt-5',
      'opt-6',
      'opt-7',
    ]);
  });

  it('tracks multi-question progress and aggregates submission answers', () => {
    const request = makeBaseRequest({
      questions: [
        {
          header: 'Campaign angle',
          id: 'q1',
          options: [
            { id: 'workflow', label: 'Creator workflow' },
            { id: 'stack', label: 'Stack consolidation' },
          ],
          prompt: 'Which angle should lead?',
        },
        {
          header: 'Channels',
          id: 'q2',
          isMultiSelect: true,
          options: [
            { id: 'x', label: 'X' },
            { id: 'li', label: 'LinkedIn' },
          ],
          prompt: 'Which channels?',
        },
      ],
    });
    const questions = normalizeInputRequestQuestions(request);

    const step1Empty = derivePendingInputProgress(questions, {}, 0);
    expect(step1Empty.canAdvance).toBe(false);
    expect(step1Empty.isFirstQuestion).toBe(true);
    expect(step1Empty.isLastQuestion).toBe(false);

    const step1Picked = derivePendingInputProgress(
      questions,
      { q1: { customAnswer: '', selectedOptionIds: ['workflow'] } },
      0,
    );
    expect(step1Picked.canAdvance).toBe(true);
    expect(step1Picked.isComplete).toBe(false);

    const answers = {
      q1: { customAnswer: '', selectedOptionIds: ['workflow'] },
      q2: { customAnswer: '', selectedOptionIds: ['x', 'li'] },
    };
    const step2Done = derivePendingInputProgress(questions, answers, 1);
    expect(step2Done.isLastQuestion).toBe(true);
    expect(step2Done.canAdvance).toBe(true);
    expect(step2Done.isComplete).toBe(true);

    expect(buildPendingInputSubmission(questions, answers)).toEqual({
      answer: 'Campaign angle: Creator workflow\nChannels: X, LinkedIn',
      optionIds: ['workflow', 'x', 'li'],
    });
  });

  it('prefers custom free-text over selected options when submitting', () => {
    const questions = normalizeInputRequestQuestions(makeBaseRequest());
    const submission = buildPendingInputSubmission(questions, {
      'req-1': {
        customAnswer: 'Use custom schedule',
        selectedOptionIds: ['a'],
      },
    });

    expect(submission).toEqual({ answer: 'Use custom schedule' });
  });

  it('resolves bare 1-9 outside editable controls and Alt/Ctrl+digit inside the composer shell', () => {
    const shell = document.createElement('div');
    shell.dataset.testid = 'agent-chat-input-shell';
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    shell.appendChild(editor);
    document.body.appendChild(shell);

    try {
      const outsideEvent = new KeyboardEvent('keydown', { key: '2' });
      Object.defineProperty(outsideEvent, 'target', { value: document.body });
      expect(resolveOptionShortcutDigit(outsideEvent, true)).toBe(2);

      // Bare digit inside composer editor should type normally, not trigger shortcut.
      const bareInComposer = new KeyboardEvent('keydown', {
        code: 'Digit2',
        key: '2',
      });
      Object.defineProperty(bareInComposer, 'target', { value: editor });
      expect(
        Number.isNaN(resolveOptionShortcutDigit(bareInComposer, true)),
      ).toBe(true);

      // Option+2 (macOS, non-ASCII '™') inside composer selects option 2.
      const optionInComposer = new KeyboardEvent('keydown', {
        altKey: true,
        code: 'Digit2',
        key: '™',
      });
      Object.defineProperty(optionInComposer, 'target', { value: editor });
      expect(resolveOptionShortcutDigit(optionInComposer, true)).toBe(2);

      // Control+3 on macOS inside composer selects option 3.
      const ctrlInComposer = new KeyboardEvent('keydown', {
        code: 'Digit3',
        ctrlKey: true,
        key: '3',
      });
      Object.defineProperty(ctrlInComposer, 'target', { value: editor });
      expect(resolveOptionShortcutDigit(ctrlInComposer, true)).toBe(3);

      // Option+3 that produces printable ASCII '#' on UK macOS stays typing.
      const ukHashInComposer = new KeyboardEvent('keydown', {
        altKey: true,
        code: 'Digit3',
        key: '#',
      });
      Object.defineProperty(ukHashInComposer, 'target', { value: editor });
      expect(
        Number.isNaN(resolveOptionShortcutDigit(ukHashInComposer, true)),
      ).toBe(true);
    } finally {
      shell.remove();
    }
  });
});
