import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import type { ExecutionResult } from '@/features/workflows/services/workflow-api';
import {
  getReferenceCandidateIds,
  getRunInputTexts,
  getRunTexts,
  isFinishedAfterRun,
  isRunReference,
} from './run-content';

const PICTURE_ID = 'cmf0picture0000000000001';
const VIDEO_ID = 'cmf0video000000000000001';

const run = {
  completedAt: '2026-12-20T09:01:35.000Z',
  createdAt: '2026-12-20T09:00:00.000Z',
  id: 'run-1',
  inputValues: {
    durationSeconds: 8,
    prompt: 'A lighthouse in a storm',
    referenceImage: PICTURE_ID,
    sourceUrl: 'https://example.com/post',
  },
  nodeResults: [
    {
      nodeId: 'writePrompt',
      nodeType: 'llm',
      output: { content: 'Waves crash on a lighthouse, slow push in' },
      startedAt: '2026-12-20T09:00:00.000Z',
    },
    {
      input: { prompt: 'Waves crash on a lighthouse, slow push in' },
      nodeId: 'video',
      nodeType: 'videoGen',
      output: {
        id: VIDEO_ID,
        sourceUrl: `https://media.example.com/images/${PICTURE_ID}`,
      },
      startedAt: '2026-12-20T09:00:10.000Z',
    },
    {
      nodeId: 'caption',
      nodeType: 'llm',
      output: { text: 'Storm season is here.' },
      startedAt: '2026-12-20T09:01:00.000Z',
    },
    {
      input: { caption: 'Storm season is here.' },
      nodeId: 'collect',
      nodeType: 'workflow.collect-output',
      output: { text: 'Storm season is here.' },
      startedAt: '2026-12-20T09:01:30.000Z',
    },
  ],
} as unknown as ExecutionResult;

describe('run content', () => {
  it('shows the text a run ends with, not the prompt one step wrote for the next', () => {
    expect(getRunTexts(run)).toEqual([
      { nodeId: 'caption', text: 'Storm season is here.' },
    ]);
  });

  it('does not repeat what the run was given as something it made', () => {
    expect(
      getRunTexts({
        ...run,
        inputValues: { caption: 'Storm season is here.' },
      }),
    ).toEqual([]);
  });

  it('names what a person typed and leaves ids and links out', () => {
    expect(getRunInputTexts(run)).toEqual([
      { key: 'durationSeconds', label: 'Duration Seconds', value: '8' },
      { key: 'prompt', label: 'Prompt', value: 'A lighthouse in a storm' },
    ]);
  });

  it('looks for references among the assets the run handled but did not make', () => {
    expect(getReferenceCandidateIds(run, [VIDEO_ID])).toEqual([PICTURE_ID]);
  });

  it('counts only an asset older than the run as something it was given', () => {
    const at = (createdAt: string) => ({ createdAt }) as IIngredient;

    expect(isRunReference(at('2026-12-19T09:00:00.000Z'), run)).toBe(true);
    expect(isRunReference(at('2026-12-20T09:00:30.000Z'), run)).toBe(false);
  });

  it.each([
    ['2026-12-20T09:01:36.000Z', false],
    ['2026-12-23T02:01:35.000Z', true],
  ])(
    'knows whether a step that ended at %s outlived the run',
    (completedAt, isLate) => {
      expect(isFinishedAfterRun({ completedAt }, run)).toBe(isLate);
    },
  );
});
