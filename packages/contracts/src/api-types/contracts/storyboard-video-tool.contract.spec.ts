import { describe, expect, it } from 'vitest';
import type { StoryboardPlan } from './storyboard-plan.contract';
import {
  editStoryboardAssetBible,
  editStoryboardVideoShots,
  storyboardVideoToolSchema,
} from './storyboard-video-tool.contract';

const plan: StoryboardPlan = {
  videoModelKey: null,
  title: 'Late',
  logline: '',
  format: '9:16',
  runtimeBudgetSeconds: 12,
  styleReferenceAssetIds: [],
  cast: [],
  assetBible: [
    {
      id: 'clock',
      kind: 'prop',
      label: 'Clock',
      sourceAssetIds: [],
      variantAssetIds: ['clock-1'],
    },
  ],
  shots: [
    {
      id: 'shot-1',
      ordinal: 1,
      action: 'Mia checks the clock.',
      onScreenSpeaker: false,
      durationSeconds: 6,
      stillFreshness: 'missing',
      transition: 'cut',
    },
  ],
};

describe('storyboard video tool contract', () => {
  it('refuses an unknown shot id', () => {
    expect(() =>
      editStoryboardVideoShots(plan, {
        shots: [{ id: 'shot-9', action: 'Run.' }],
      }),
    ).toThrow('Unknown shot ids: shot-9');
  });

  it('refuses shot edits on a slideshow', () => {
    expect(() =>
      editStoryboardVideoShots({ ...plan, kind: 'slideshow' }, {}),
    ).toThrow('This storyboard is not a shot-by-shot video.');
  });

  it('cuts instead of interpolating into a removed shot', () => {
    const [shot] = plan.shots;
    const three: StoryboardPlan = {
      ...plan,
      shots: [
        { ...shot, transition: 'interpolate' },
        { ...shot, id: 'shot-2', ordinal: 2 },
        { ...shot, id: 'shot-3', ordinal: 3 },
      ],
    };

    expect(
      editStoryboardVideoShots(three, { removeShotIds: ['shot-2'] }).shots,
    ).toEqual([
      { ...shot, transition: 'cut' },
      { ...shot, id: 'shot-3', ordinal: 2 },
    ]);
  });

  it('refuses to change a shot it removes', () => {
    expect(() =>
      editStoryboardVideoShots(plan, {
        removeShotIds: ['shot-1'],
        shots: [{ id: 'shot-1', action: 'Run.' }],
      }),
    ).toThrow('Change or remove a shot, not both: shot-1');
  });

  it('removes an entry by id', () => {
    expect(
      editStoryboardAssetBible(plan, { removeEntryIds: ['clock'] }).assetBible,
    ).toEqual([]);
  });

  it.each([
    [
      'a quote for assets without an action',
      { stage: 'assets', entryId: 'clock' },
      false,
    ],
    ['a quote for every shot without a draft', { stage: 'draft' }, true],
    ['angles on a final quote', { stage: 'final', angles: ['back'] }, false],
  ])('parses %s', (_label, target, isValid) => {
    expect(
      storyboardVideoToolSchema.safeParse({
        action: 'quote',
        brandId: 'brand-1',
        runId: 'run-1',
        expectedRevision: 2,
        ...target,
      }).success,
    ).toBe(isValid);
  });

  it.each([
    ['a Library asset', { assetId: 'video-1' }, true],
    ['no asset', {}, false],
    ['an unknown field', { assetId: 'video-1', brief: 'x' }, false],
  ])('parses a reverse with %s', (_label, fields, isValid) => {
    expect(
      storyboardVideoToolSchema.safeParse({
        action: 'reverse',
        brandId: 'brand-1',
        runId: 'run-1',
        expectedRevision: 2,
        ...fields,
      }).success,
    ).toBe(isValid);
  });
});
