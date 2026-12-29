import {
  assembleStoryboardDraft,
  fitStoryboardCuts,
  fitStoryboardDurations,
  fitStoryboardSectionLabels,
  type StoryboardDraftOutput,
  type StoryboardDraftRequest,
  storyboardMaxShots,
} from '@api/collections/content-runs/services/storyboard-plan-draft';
import {
  STORYBOARD_BRAND_CONTEXT_UNAVAILABLE,
  StoryboardPlanDraftService,
} from '@api/collections/content-runs/services/storyboard-plan-draft.service';
import type { StoryboardPlan } from '@genfeedai/contracts/api-types/contracts/storyboard-plan.contract';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import {
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

const emptyPlan: StoryboardPlan = {
  videoModelKey: null,
  title: '',
  logline: '',
  format: '9:16',
  runtimeBudgetSeconds: 12,
  styleReferenceAssetIds: [],
  cast: [],
  shots: [],
};

function drafted(
  overrides: Partial<StoryboardDraftOutput['shots'][number]> = {},
): StoryboardDraftOutput['shots'][number] {
  return {
    existingShotId: null,
    sectionLabel: 'Open',
    action: 'A hand lifts the product.',
    dialogue: null,
    speakerId: null,
    isSpokenOnScreen: false,
    durationSeconds: 5,
    cuts: [],
    sfx: [],
    ...overrides,
  };
}

function request(
  overrides: Partial<StoryboardDraftRequest> = {},
): StoryboardDraftRequest {
  return {
    brandId: 'brand-1',
    organizationId: 'org-1',
    userId: 'user-1',
    brand: { name: 'Acme' },
    brief: 'Launch the new bottle.',
    current: emptyPlan,
    mode: 'draft',
    model: { hasInterpolation: false, supportedDurationsSeconds: [4, 6, 8] },
    runtimeBudgetSeconds: 12,
    ...overrides,
  };
}

describe('fitStoryboardCuts', () => {
  const cut = (
    startSeconds: number,
    endSeconds: number,
    camera: string | null = null,
  ) => ({
    startSeconds,
    endSeconds,
    framing: 'Close-up',
    camera,
  });

  it.each([
    [
      [cut(0, 2), cut(2, 6, ' slow push-in ')],
      6,
      [
        { startSeconds: 0, endSeconds: 2, framing: 'Close-up' },
        {
          startSeconds: 2,
          endSeconds: 6,
          framing: 'Close-up',
          camera: 'slow push-in',
        },
      ],
    ],
    [
      [cut(2, 8), cut(0, 2)],
      4,
      [
        { startSeconds: 0, endSeconds: 1, framing: 'Close-up' },
        { startSeconds: 1, endSeconds: 4, framing: 'Close-up' },
      ],
    ],
    [
      [cut(0, 3), cut(2, 3)],
      6,
      [{ startSeconds: 0, endSeconds: 3, framing: 'Close-up' }],
    ],
    [[], 6, undefined],
  ])('fits %j into %s seconds', (drafted, duration, expected) => {
    expect(fitStoryboardCuts(drafted, duration)).toEqual(expected);
  });
});

describe('fitStoryboardDurations', () => {
  it('snaps to supported lengths and lets the lower one win ties', () => {
    expect(fitStoryboardDurations([5, 7.2], [4, 6, 8], 30)).toEqual([4, 8]);
  });

  it('shortens the longest shots until the total fits the budget', () => {
    const fitted = fitStoryboardDurations([8, 8, 8], [4, 6, 8], 18);
    expect(fitted.reduce((sum, value) => sum + value, 0)).toBeLessThanOrEqual(
      18,
    );
    expect(fitted.every((value) => [4, 6, 8].includes(value))).toBe(true);
  });

  it('rejects a budget that cannot hold the shots at the shortest length', () => {
    expect(() => fitStoryboardDurations([4, 4, 4], [4, 6], 11)).toThrow(
      ConflictException,
    );
  });

  it('caps the shot count by the budget and the contract', () => {
    expect(storyboardMaxShots([4, 6], 30)).toBe(7);
    expect(storyboardMaxShots([1], 60)).toBe(12);
  });
});

describe('assembleStoryboardDraft', () => {
  it('creates new shots with fresh ids, cut transitions and no stills', () => {
    const plan = assembleStoryboardDraft(request(), {
      title: 'Bottle launch',
      logline: 'A bottle changes the day.',
      shots: [drafted(), drafted({ sectionLabel: 'Close' })],
    });
    expect(plan.shots.map((shot) => shot.ordinal)).toEqual([1, 2]);
    expect(new Set(plan.shots.map((shot) => shot.id)).size).toBe(2);
    for (const shot of plan.shots) {
      expect(shot).toMatchObject({
        transition: 'cut',
        stillFreshness: 'missing',
        onScreenSpeaker: false,
      });
      expect(shot.stillAssetId).toBeUndefined();
    }
    expect(plan.runtimeBudgetSeconds).toBe(12);
    expect(plan.shots.map((shot) => shot.durationSeconds)).toEqual([4, 4]);
  });

  it('keeps the seeded still on the first shot', () => {
    const plan = assembleStoryboardDraft(
      request({
        current: {
          ...emptyPlan,
          shots: [
            {
              id: 'seed',
              ordinal: 1,
              action: '',
              onScreenSpeaker: false,
              durationSeconds: null,
              stillAssetId: 'image-1',
              stillFreshness: 'stale',
              transition: 'cut',
            },
          ],
        },
      }),
      { title: 'T', logline: '', shots: [drafted(), drafted()] },
    );
    expect(plan.shots[0]).toMatchObject({
      id: 'seed',
      stillAssetId: 'image-1',
    });
  });

  it('adds a voiceless narrator when dialogue has no cast', () => {
    const plan = assembleStoryboardDraft(request(), {
      title: 'T',
      logline: '',
      shots: [
        drafted({ dialogue: 'Meet the bottle.', isSpokenOnScreen: true }),
        drafted(),
      ],
    });
    expect(plan.cast).toHaveLength(1);
    expect(plan.cast[0]).toMatchObject({ name: 'Narrator' });
    expect(plan.cast[0].voiceId).toBeUndefined();
    expect(plan.shots[0]).toMatchObject({
      dialogue: 'Meet the bottle.',
      speakerId: plan.cast[0].id,
      onScreenSpeaker: false,
    });
  });

  it('uses a named cast member and drops dialogue with an unknown speaker', () => {
    const cast = [
      { id: 'ana', name: 'Ana', avatarAssetId: 'av-1', referenceAssetIds: [] },
      { id: 'bo', name: 'Bo', referenceAssetIds: [] },
    ];
    const plan = assembleStoryboardDraft(
      request({ current: { ...emptyPlan, cast } }),
      {
        title: 'T',
        logline: '',
        shots: [
          drafted({
            dialogue: 'Hi.',
            speakerId: 'ana',
            isSpokenOnScreen: true,
          }),
          drafted({ dialogue: 'Lost line.', speakerId: 'nobody' }),
        ],
      },
    );
    expect(plan.cast).toEqual(cast);
    expect(plan.shots[0]).toMatchObject({
      speakerId: 'ana',
      onScreenSpeaker: true,
    });
    expect(plan.shots[1].dialogue).toBeUndefined();
    expect(plan.shots[1].speakerId).toBeUndefined();
  });

  it('rejects more shots than the budget allows', () => {
    expect(() =>
      assembleStoryboardDraft(request({ runtimeBudgetSeconds: 8 }), {
        title: 'T',
        logline: '',
        shots: [drafted(), drafted(), drafted()],
      }),
    ).toThrow();
  });

  it.each([
    ['keeps', 'the direction is unchanged', {}, 'Handheld, rain.'],
    ['drops', 'the sound changes', { sfx: ['thunder'] }, undefined],
    [
      'drops',
      'the cuts change',
      {
        cuts: [
          { startSeconds: 0, endSeconds: 2, framing: 'Wide', camera: null },
        ],
      },
      undefined,
    ],
    ['drops', 'the action changes', { action: 'A hand drops it.' }, undefined],
  ])(
    '%s a hand-written video prompt when %s',
    (_verb, _when, change, expected) => {
      const current: StoryboardPlan = {
        ...emptyPlan,
        shots: [
          {
            id: 'a',
            ordinal: 1,
            action: 'A hand lifts the product.',
            onScreenSpeaker: false,
            durationSeconds: 4,
            stillFreshness: 'missing',
            transition: 'cut',
            videoPrompt: 'Handheld, rain.',
          },
        ],
      };
      const plan = assembleStoryboardDraft(
        request({ current, mode: 'revise' }),
        {
          title: 'T',
          logline: '',
          shots: [
            drafted({ existingShotId: 'a', durationSeconds: 4, ...change }),
          ],
        },
      );
      expect(plan.shots[0].videoPrompt).toBe(expected);
    },
  );

  it('keeps ids and notes of referenced shots when revising', () => {
    const current: StoryboardPlan = {
      ...emptyPlan,
      shots: [
        {
          id: 'a',
          ordinal: 1,
          action: 'Old',
          notes: 'private',
          onScreenSpeaker: false,
          durationSeconds: 4,
          stillAssetId: 'image-a',
          stillFreshness: 'fresh',
          transition: 'stitch',
        },
        {
          id: 'b',
          ordinal: 2,
          action: 'Gone',
          onScreenSpeaker: false,
          durationSeconds: 4,
          stillFreshness: 'missing',
          transition: 'cut',
        },
      ],
    };
    const plan = assembleStoryboardDraft(
      request({ current, mode: 'revise', instruction: 'Add a finale' }),
      {
        title: 'T',
        logline: '',
        shots: [
          drafted({ existingShotId: 'a', action: 'Old' }),
          drafted({ existingShotId: 'missing-id', action: 'Finale' }),
        ],
      },
    );
    expect(plan.shots[0]).toMatchObject({
      id: 'a',
      notes: 'private',
      stillAssetId: 'image-a',
      transition: 'stitch',
    });
    expect(plan.shots[1].id).not.toBe('missing-id');
    expect(plan.shots.map((shot) => shot.id)).not.toContain('b');
  });
});

describe('StoryboardPlanDraftService', () => {
  const output: StoryboardDraftOutput = {
    title: 'Bottle launch',
    logline: '',
    shots: [drafted(), drafted()],
  };
  function build(
    content: string | Error,
    brief: { brief: unknown; formatted: string } = {
      brief: { id: 'brief-1' },
      formatted: 'BRAND BRIEF: org directive, guardrails, criteria.',
    },
  ) {
    const chatCompletion = vi.fn(async () => {
      if (content instanceof Error) throw content;
      return { choices: [{ message: { content } }] };
    });
    const error = vi.fn();
    const warn = vi.fn();
    const resolveTextBrief = vi.fn(async () => brief.brief);
    const formatBrief = vi.fn(() => brief.formatted);
    const formatBriefWithinBudget = vi.fn(() => brief.formatted);
    const service = new StoryboardPlanDraftService(
      { formatBrief, formatBriefWithinBudget, resolveTextBrief } as never,
      { chatCompletion } as never,
      { error, warn } as never,
    );
    return {
      service,
      chatCompletion,
      error,
      formatBrief,
      formatBriefWithinBudget,
      resolveTextBrief,
      warn,
    };
  }

  it('asks for structured output and returns a fitted plan', async () => {
    const { service, chatCompletion } = build(JSON.stringify(output));
    const { plan } = await service.draft(request());
    expect(plan.shots).toHaveLength(2);
    expect(chatCompletion).toHaveBeenCalledWith(
      expect.objectContaining({
        response_format: expect.objectContaining({ type: 'json_schema' }),
      }),
    );
  });

  it('sends the provider a schema without the JSON Schema keywords it rejects', async () => {
    const { service, chatCompletion } = build(JSON.stringify(output));
    await service.draft(request());
    const call = chatCompletion.mock.calls[0] as unknown as [
      { response_format: { json_schema: { schema: unknown } } },
    ];
    const sent = JSON.stringify(call[0].response_format.json_schema.schema);
    for (const keyword of [
      '$schema',
      'minLength',
      'maxLength',
      'minItems',
      'maxItems',
      'exclusiveMinimum',
      'maximum',
      'minimum',
    ]) {
      expect(sent).not.toContain(`"${keyword}"`);
    }
  });

  it('drafts against a brand brief longer than the 6,000 character default', async () => {
    const { service, chatCompletion } = build(JSON.stringify(output), {
      brief: { id: 'b' },
      formatted: 'x'.repeat(9_000),
    });
    const { plan } = await service.draft(request());
    expect(plan.shots).toHaveLength(2);
    expect(chatCompletion).toHaveBeenCalledTimes(1);
  });

  it('keeps the draft when the model runs a section label over 40 characters', async () => {
    const { service } = build(
      JSON.stringify({
        ...output,
        shots: [
          drafted({
            sectionLabel:
              'The moment the product finally reaches the customer door',
          }),
          drafted(),
        ],
      }),
    );
    const { plan } = await service.draft(request());
    expect(plan.shots).toHaveLength(2);
    expect(plan.shots[0].sectionLabel).toBe(
      'The moment the product finally reaches t',
    );
  });

  it('drafts from the default packs and says so when the brand rules could not be read', async () => {
    const { service, chatCompletion } = build(JSON.stringify(output), {
      brief: { receipts: { brandOs: 'none', fallback: 'default_packs' } },
      formatted: 'DEFAULT BRIEF',
    });
    const result = await service.draft(request());
    expect(result.plan.shots).toHaveLength(2);
    expect(result.notice).toContain("Genfeed's default style");
    const [call] = chatCompletion.mock.calls as unknown as [
      [{ messages: { content: string }[] }],
    ];
    expect(call[0].messages[0].content).toContain('DEFAULT BRIEF');
  });

  it('gives no notice when the brand rules applied', async () => {
    const { service } = build(JSON.stringify(output));
    const result = await service.draft(request());
    expect(result).not.toHaveProperty('notice');
  });

  it('uses a model with a zero-data-retention endpoint', async () => {
    const { service, chatCompletion } = build(JSON.stringify(output));
    await service.draft(request());
    expect(chatCompletion).toHaveBeenCalledWith(
      expect.objectContaining({ model: LLM_DEFAULTS.productTextFallback }),
    );
  });

  it('plans one continuous take when one shot is asked for', async () => {
    const { service, chatCompletion } = build(
      JSON.stringify({ ...output, shots: [drafted({ durationSeconds: 8 })] }),
    );
    const { plan } = await service.draft(
      request({ instruction: 'One continuous take.', shotCount: 1 }),
    );
    expect(plan.shots.map((shot) => shot.durationSeconds)).toEqual([8]);
    const [call] = chatCompletion.mock.calls as unknown as [
      [{ messages: { content: string }[] }],
    ];
    expect(call[0].messages[0].content).toContain('Return exactly 1 shot ');
  });

  it('never returns another number of shots than the one asked for', async () => {
    const { service, chatCompletion } = build(JSON.stringify(output));
    await expect(
      service.draft(request({ shotCount: 1 })),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(chatCompletion).toHaveBeenCalledTimes(2);
  });

  it('says why the number of shots asked for cannot be planned', async () => {
    const { service, chatCompletion } = build(JSON.stringify(output));
    await expect(service.draft(request({ shotCount: 4 }))).rejects.toThrow(
      '4 shots do not fit: at most 3 fit the 12 second runtime budget',
    );
    expect(chatCompletion).not.toHaveBeenCalled();
  });

  it('retries once when the model returns no shots and succeeds on a valid retry', async () => {
    const { service, chatCompletion, error } = build(JSON.stringify(output));
    chatCompletion
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: JSON.stringify({ ...output, shots: [] }),
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        choices: [{ message: { content: JSON.stringify(output) } }],
      });

    const { plan } = await service.draft(request());

    expect(plan.shots).toHaveLength(2);
    expect(error).not.toHaveBeenCalled();
  });

  it.each([
    ['provider failure', new Error('upstream 500')],
    ['non-JSON output', 'not json'],
    ['schema-invalid output', JSON.stringify({ title: 'T' })],
  ])('maps %s to a retryable error', async (_name, content) => {
    const { service, error } = build(content);
    await expect(service.draft(request())).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(error).toHaveBeenCalled();
  });

  it('fails before calling the model when the budget cannot hold one shot', async () => {
    const { service, chatCompletion } = build(JSON.stringify(output));
    await expect(
      service.draft(request({ runtimeBudgetSeconds: 3 })),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(chatCompletion).not.toHaveBeenCalled();
  });

  it('writes the plan against the composed harness brief for the acting user', async () => {
    const { service, chatCompletion, resolveTextBrief } = build(
      JSON.stringify(output),
    );
    await service.draft(request());
    expect(resolveTextBrief).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand-1',
        contentType: 'video-script',
        organizationId: 'org-1',
        userId: 'user-1',
      }),
    );
    const [call] = chatCompletion.mock.calls as unknown as [
      [{ messages: { content: string; role: string }[] }],
    ];
    expect(call[0].messages[0].content).toContain(
      'BRAND BRIEF: org directive, guardrails, criteria.',
    );
  });

  it.each([
    ['no brief', { brief: null, formatted: '' }],
    ['an empty brief', { brief: { id: 'b' }, formatted: '   ' }],
    [
      'an over-budget brief',
      { brief: { id: 'b' }, formatted: 'x'.repeat(24_001) },
    ],
  ])(
    'refuses %s with a retryable 503 before any model call',
    async (_name, brief) => {
      const { service, chatCompletion } = build(JSON.stringify(output), brief);
      await expect(service.draft(request())).rejects.toThrow(
        STORYBOARD_BRAND_CONTEXT_UNAVAILABLE,
      );
      await expect(service.draft(request())).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(chatCompletion).not.toHaveBeenCalled();
    },
  );

  it('lets a brand access refusal through without calling the model', async () => {
    const { service, chatCompletion, resolveTextBrief } = build(
      JSON.stringify(output),
    );
    resolveTextBrief.mockRejectedValueOnce(new ForbiddenException('No access'));
    await expect(service.draft(request())).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(chatCompletion).not.toHaveBeenCalled();
  });

  it('writes the long-form script against the same brief and refuses without it', async () => {
    const longForm = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
      brand: { name: 'Acme' },
      brief: 'My voice note.',
      current: emptyPlan,
      mode: 'draft' as const,
      runtimeBudgetSeconds: 120,
    };
    const ok = build(new Error('stop after the prompt'));
    await expect(ok.service.draftLongForm(longForm)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    const [call] = ok.chatCompletion.mock.calls as unknown as [
      [{ messages: { content: string }[] }],
    ];
    expect(call[0].messages[0].content).toContain('BRAND BRIEF');

    const missing = build(JSON.stringify(output), {
      brief: null,
      formatted: '',
    });
    await expect(missing.service.draftLongForm(longForm)).rejects.toThrow(
      STORYBOARD_BRAND_CONTEXT_UNAVAILABLE,
    );
    expect(missing.chatCompletion).not.toHaveBeenCalled();
  });
});

describe('fitStoryboardSectionLabels', () => {
  it('cuts a label that runs over 40 characters and leaves the rest alone', () => {
    const long = 'The moment the product finally reaches the customer door';
    const fitted = fitStoryboardSectionLabels({
      title: long,
      shots: [
        { sectionLabel: `  ${long}  `, action: long },
        { sectionLabel: 'Open' },
      ],
    }) as { title: string; shots: { sectionLabel: string; action?: string }[] };

    expect(fitted.shots[0].sectionLabel).toBe(long.slice(0, 40).trimEnd());
    expect(fitted.shots[0].sectionLabel.length).toBeLessThanOrEqual(40);
    expect(fitted.shots[0].action).toBe(long);
    expect(fitted.shots[1].sectionLabel).toBe('Open');
    expect(fitted.title).toBe(long);
  });

  it('does not leave half of an emoji at the cut', () => {
    const label = `${'a'.repeat(39)}😀 and more`;
    const fitted = fitStoryboardSectionLabels({ sectionLabel: label }) as {
      sectionLabel: string;
    };

    expect(fitted.sectionLabel).toBe('a'.repeat(39));
  });

  it('passes a reply that is not an object through unchanged', () => {
    expect(fitStoryboardSectionLabels(null)).toBeNull();
    expect(fitStoryboardSectionLabels('text')).toBe('text');
  });
});
