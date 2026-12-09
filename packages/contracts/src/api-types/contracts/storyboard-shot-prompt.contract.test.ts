import { describe, expect, it } from 'vitest';
import {
  type StoryboardPlan,
  type StoryboardShot,
  storyboardPlanSchema,
} from './storyboard-plan.contract';
import { compileStoryboardShotPrompt } from './storyboard-shot-prompt.contract';

function shot(overrides: Partial<StoryboardShot> = {}): StoryboardShot {
  return {
    id: 'shot-1',
    ordinal: 1,
    action: 'Mia checks the clock and runs for the door.',
    dialogue: 'I am late.',
    speakerId: 'mia',
    onScreenSpeaker: false,
    durationSeconds: 6,
    stillAssetId: 'still-1',
    stillFreshness: 'fresh',
    transition: 'cut',
    ...overrides,
  };
}

function plan(shots: StoryboardShot[] = [shot()]): StoryboardPlan {
  return {
    videoModelKey: null,
    title: 'Late',
    logline: '',
    format: '9:16',
    runtimeBudgetSeconds: 30,
    styleReferenceAssetIds: ['style-1'],
    cast: [{ id: 'mia', name: 'Mia', referenceAssetIds: ['mia-1'] }],
    shots,
  };
}

function issueMessages(value: StoryboardPlan): string[] {
  const result = storyboardPlanSchema.safeParse(value);
  return result.success
    ? []
    : result.error.issues.map((issue) => issue.message);
}

describe('compileStoryboardShotPrompt', () => {
  it('writes the timed cuts, the line and the sound effects in order', () => {
    const value = shot({
      cuts: [
        { startSeconds: 0, endSeconds: 2, framing: 'Close-up on the clock' },
        {
          startSeconds: 2,
          endSeconds: 6,
          framing: 'Side profile of Mia',
          camera: 'handheld tracking',
        },
      ],
      sfx: ['ticking clock', 'door slam'],
      referenceRoles: [
        { assetId: 'face-1', role: 'character_face', label: 'Mia' },
        { assetId: 'room-1', role: 'environment', label: 'Kitchen' },
      ],
    });
    expect(
      compileStoryboardShotPrompt(plan([value]), value, {
        isAudioEnabled: true,
        maxReferences: 9,
      }),
    ).toEqual({
      prompt:
        'Reference images: image 1 is the opening frame; image 2 is the environment (Kitchen); image 3 is the face of Mia. Mia checks the clock and runs for the door. 0-2s: Close-up on the clock. 2-6s: Side profile of Mia, handheld tracking. Spoken line: "I am late." Sound effects: ticking clock, door slam. Keep every person consistent with the reference images.',
      referenceAssetIds: ['still-1', 'room-1', 'face-1', 'mia-1', 'style-1'],
      namedReferenceCount: 3,
      isCustom: false,
    });
  });

  it('leaves sound out for a silent model and caps the references', () => {
    const value = shot({ sfx: ['ticking clock'] });
    expect(
      compileStoryboardShotPrompt(plan([value]), value, {
        isAudioEnabled: false,
        maxReferences: 2,
      }),
    ).toEqual({
      prompt:
        'Mia checks the clock and runs for the door. Keep every person consistent with the reference images.',
      referenceAssetIds: ['still-1', 'mia-1'],
      namedReferenceCount: 1,
      isCustom: false,
    });
  });

  it('names the chosen face and body of each cast member in the shot', () => {
    const value = shot({ dialogue: undefined });
    expect(
      compileStoryboardShotPrompt(
        {
          ...plan([value]),
          assetBible: [
            {
              id: 'mia-face',
              kind: 'character_face',
              label: 'Mia face',
              castMemberId: 'mia',
              sourceAssetIds: ['photo-1'],
              variantAssetIds: [],
              chosenAssetId: 'photo-1',
            },
            {
              id: 'mia-body',
              kind: 'character_body',
              label: 'Mia costume',
              castMemberId: 'mia',
              sourceAssetIds: [],
              variantAssetIds: ['body-1', 'body-2'],
              chosenAssetId: 'body-2',
            },
            {
              id: 'clock',
              kind: 'prop',
              label: 'Clock',
              sourceAssetIds: [],
              variantAssetIds: ['clock-1'],
              chosenAssetId: 'clock-1',
            },
          ],
        },
        value,
        { isAudioEnabled: true, maxReferences: 9 },
      ),
    ).toEqual({
      prompt:
        'Reference images: image 1 is the opening frame; image 2 is the face of Mia; image 3 is the body and costume of Mia. Mia checks the clock and runs for the door. Keep every person consistent with the reference images.',
      referenceAssetIds: ['still-1', 'photo-1', 'body-2', 'mia-1', 'style-1'],
      namedReferenceCount: 3,
      isCustom: false,
    });
  });

  it('sends the prompt the person wrote in place of the compiled one', () => {
    const value = shot({ videoPrompt: 'Handheld, rain on the window.' });
    expect(
      compileStoryboardShotPrompt(plan([value]), value, {
        isAudioEnabled: true,
        maxReferences: 4,
      }),
    ).toMatchObject({
      prompt: 'Handheld, rain on the window.',
      referenceAssetIds: ['still-1', 'mia-1', 'style-1'],
      isCustom: true,
    });
  });

  it('describes a still that also has a role both ways and sends it once', () => {
    const value = shot({
      dialogue: undefined,
      cuts: [{ startSeconds: 0.25, endSeconds: 1.05, framing: 'Close-up' }],
      referenceRoles: [
        { assetId: 'still-1', role: 'environment', label: 'Kitchen' },
      ],
    });
    expect(
      compileStoryboardShotPrompt(plan([value]), value, {
        isAudioEnabled: false,
        maxReferences: 9,
      }),
    ).toEqual({
      prompt:
        'Reference images: image 1 is the opening frame and the environment (Kitchen). Mia checks the clock and runs for the door. 0.25-1.05s: Close-up. Keep every person consistent with the reference images.',
      referenceAssetIds: ['still-1', 'mia-1', 'style-1'],
      namedReferenceCount: 1,
      isCustom: false,
    });
  });
});

describe('storyboardPlanSchema shot cuts', () => {
  it.each([
    [
      [{ startSeconds: 2, endSeconds: 1, framing: 'Wide' }],
      'A cut must end after it starts.',
    ],
    [
      [
        { startSeconds: 0, endSeconds: 3, framing: 'Wide' },
        { startSeconds: 2, endSeconds: 4, framing: 'Close' },
      ],
      'Cuts must follow each other without overlapping.',
    ],
    [
      [{ startSeconds: 0, endSeconds: 7, framing: 'Wide' }],
      'A cut must end inside its shot.',
    ],
  ])('rejects %j', (cuts, message) => {
    expect(issueMessages(plan([shot({ cuts })]))).toContain(message);
  });

  it('rejects one image with two roles in a shot', () => {
    expect(
      issueMessages(
        plan([
          shot({
            referenceRoles: [
              { assetId: 'a', role: 'environment' },
              { assetId: 'a', role: 'prop' },
            ],
          }),
        ]),
      ),
    ).toContain('Give each reference image one role.');
  });
});

describe('storyboardPlanSchema asset bible', () => {
  const entry = {
    id: 'mia-body',
    kind: 'character_body' as const,
    label: 'Mia costume',
    sourceAssetIds: [],
    variantAssetIds: ['body-1'],
  };
  it.each([
    [
      [{ ...entry, castMemberId: 'nobody' }],
      'Choose a member of the storyboard cast.',
    ],
    [
      [{ ...entry, chosenAssetId: 'other' }],
      'Choose one of the entry’s own images.',
    ],
    [[entry, entry], 'Asset bible entry IDs must be unique.'],
    [
      [{ ...entry, kind: 'prop' as const, castMemberId: 'mia' }],
      'Only a face or body belongs to a cast member.',
    ],
  ])('rejects %j', (assetBible, message) => {
    expect(issueMessages({ ...plan(), assetBible })).toContain(message);
  });
});

describe('scale lock (#12699)', () => {
  const sizedPlan = (
    action: string,
  ): { plan: StoryboardPlan; shot: StoryboardShot } => {
    const value = shot({ action, speakerId: undefined });
    return {
      shot: value,
      plan: {
        ...plan([value]),
        cast: [
          { id: 'mia', name: 'Mia', referenceAssetIds: ['mia-1'] },
          { id: 'koro', name: 'Koro', referenceAssetIds: [] },
        ],
        assetBible: [
          {
            id: 'mia-body',
            kind: 'character_body',
            label: 'Mia',
            castMemberId: 'mia',
            sourceAssetIds: [],
            variantAssetIds: [],
            realSize: { valueCm: 170, measure: 'standing height' },
          },
          {
            id: 'koro-body',
            kind: 'character_body',
            label: 'Koro',
            castMemberId: 'koro',
            sourceAssetIds: [],
            variantAssetIds: [],
            realSize: { valueCm: 34, measure: 'standing height' },
            scaleAssetId: 'koro-scale',
          },
          {
            id: 'chair',
            kind: 'prop',
            label: 'Chair',
            sourceAssetIds: [],
            variantAssetIds: [],
            realSize: { valueCm: 90, measure: 'standing height' },
          },
        ],
      },
    };
  };
  const options = { isAudioEnabled: false, maxReferences: 9 };

  it('states each included subject’s real size and how the smaller compares with the larger', () => {
    const { plan: value, shot: current } = sizedPlan(
      'Mia and Koro cross the kitchen. Koro stops at the Chair.',
    );
    const { prompt } = compileStoryboardShotPrompt(value, current, options);
    expect(prompt).toContain(
      'Real sizes, keep them in proportion: Mia is about 170 cm (standing height); Koro is about 34 cm (standing height); Chair is about 90 cm (standing height);',
    );
    expect(prompt).toContain("Koro is about 20% of Mia's standing height");
    expect(prompt).toContain("Chair is about 53% of Mia's standing height");
    expect(prompt).toContain("Koro is about 38% of Chair's standing height");
  });

  it('sends the scale photo as a named reference with its role phrase', () => {
    const { plan: value, shot: current } = sizedPlan(
      'Mia and Koro cross the kitchen.',
    );
    const compiled = compileStoryboardShotPrompt(value, current, options);
    expect(compiled.referenceAssetIds).toContain('koro-scale');
    expect(compiled.prompt).toContain(
      'is a true-size scale reference for Koro (about 34 cm, standing height)',
    );
  });

  it('leaves out a subject the shot does not include', () => {
    const { plan: value, shot: current } = sizedPlan(
      'Mia crosses the kitchen.',
    );
    const { prompt, referenceAssetIds } = compileStoryboardShotPrompt(
      value,
      current,
      options,
    );
    expect(prompt).not.toContain('Koro');
    expect(prompt).not.toContain('Chair is about');
    expect(referenceAssetIds).not.toContain('koro-scale');
  });

  it('changes nothing for a plan with no sizes', () => {
    const base = plan();
    const current = base.shots[0];
    expect(
      compileStoryboardShotPrompt(base, current, options).prompt,
    ).not.toContain('Real sizes');
  });

  it('refuses a scale reference without a real size', () => {
    const { plan: value } = sizedPlan('Mia crosses the kitchen.');
    const entry = value.assetBible?.[1];
    expect(entry).toBeDefined();
    const invalid: StoryboardPlan = {
      ...value,
      assetBible: [
        { ...(entry as NonNullable<typeof entry>), realSize: undefined },
      ],
    };
    expect(issueMessages(invalid)).toContain(
      'A scale reference needs the subject’s real size.',
    );
  });
});
