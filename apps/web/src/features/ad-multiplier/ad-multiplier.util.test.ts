import { VoiceProvider } from '@genfeedai/contracts';
import type {
  AdMultiplierRun,
  AdMultiplierVersion,
} from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import type { Voice } from '@models/ingredients/voice.model';
import { describe, expect, it } from 'vitest';
import {
  AD_MULTIPLIER_MODELS,
  checkAdMultiplierVideo,
  countAdMultiplierVersions,
  EMPTY_AD_MULTIPLIER_PICKS,
  getMissingVoiceSuppliers,
  getPriceBreakdown,
  getUsableVoices,
  groupLatestVersions,
  hasAdMultiplierEdit,
  hasNewReadyVersion,
  isAdMultiplierRunLive,
  resolvePickedVoices,
  sumRunCredits,
  toAdMultiplierSelection,
} from './ad-multiplier.util';
import { canChangeIntoVoice } from './hooks/use-ad-multiplier-options';
import type {
  AdMultiplierPicks,
  AdMultiplierVoice,
} from './props/ad-multiplier.props';

const picks = (patch: Partial<AdMultiplierPicks>): AdMultiplierPicks => ({
  ...EMPTY_AD_MULTIPLIER_PICKS,
  ...patch,
});
const select = (patch: Partial<AdMultiplierPicks>) =>
  toAdMultiplierSelection('video-1', picks(patch), new Map());

const version = (patch: Partial<AdMultiplierVersion>): AdMultiplierVersion => ({
  billing: 'settled',
  billingMode: 'platform',
  credits: 284,
  id: 'v1',
  isKept: false,
  kind: 'edit',
  language: null,
  lookId: 'maya',
  state: 'ready',
  updatedAt: '2026-12-28T10:00:00.000Z',
  ...patch,
});
const run = (versions: AdMultiplierVersion[]): AdMultiplierRun => ({
  brandId: 'brand-1',
  createdAt: '2026-12-28T10:00:00.000Z',
  id: 'run-1',
  model: null,
  organizationId: 'org-1',
  selection: select({ imageIds: ['maya'] }),
  updatedAt: '2026-12-28T10:00:00.000Z',
  versions,
});

describe('countAdMultiplierVersions', () => {
  it('multiplies people by languages and leaves the untouched original out', () => {
    expect(
      countAdMultiplierVersions(
        select({ imageIds: ['maya', 'jonas'], languages: ['es', 'de'] }),
      ),
    ).toBe(8);
  });

  it('counts the original person once something about it changes', () => {
    expect(
      countAdMultiplierVersions(
        select({ changes: { product: { instruction: 'a black bottle' } } }),
      ),
    ).toBe(1);
  });

  it('makes nothing before anything is picked', () => {
    expect(countAdMultiplierVersions(select({}))).toBe(0);
  });
});

describe('toAdMultiplierSelection', () => {
  it('sends only changes that say what to do', () => {
    expect(
      select({
        changes: {
          clothing: { imageId: 'shirt', instruction: '   ' },
          setting: { imageId: 'kitchen', instruction: ' a bright kitchen ' },
        },
      }).changes,
    ).toEqual([
      { imageId: 'kitchen', instruction: 'a bright kitchen', kind: 'setting' },
    ]);
  });

  it('sends the resolved voice of each person', () => {
    expect(
      toAdMultiplierSelection(
        'video-1',
        picks({ imageIds: ['maya', 'jonas'] }),
        new Map([['maya', 'voice-maya']]),
      ).avatars,
    ).toEqual([
      { imageId: 'maya', voiceId: 'voice-maya' },
      { imageId: 'jonas' },
    ]);
  });
});

describe('resolvePickedVoices', () => {
  const people = [
    { imageId: 'maya', name: 'Maya', ownVoiceId: 'voice-maya' },
    { imageId: 'sam', name: 'Sam', ownVoiceId: 'voice-elsewhere' },
  ];
  const voices: AdMultiplierVoice[] = [
    { id: 'voice-maya', name: 'Maya', source: 'ElevenLabs' },
    { id: 'voice-2', name: 'Two', source: 'ElevenLabs' },
  ];
  const resolve = (voiceIds: AdMultiplierPicks['voiceIds']) =>
    resolvePickedVoices(
      picks({ imageIds: ['maya', 'sam'], voiceIds }),
      people,
      voices,
    );

  it("starts from the character's own voice, unless it cannot be used here", () => {
    expect([...resolve({})]).toEqual([['maya', 'voice-maya']]);
  });

  it('keeps a chosen original voice over the saved one', () => {
    expect(resolve({ maya: null }).has('maya')).toBe(false);
  });

  it('takes the voice chosen by hand', () => {
    expect(resolve({ sam: 'voice-2' }).get('sam')).toBe('voice-2');
  });
});

describe('canChangeIntoVoice', () => {
  const voice = (patch: Partial<Voice>) => patch as Voice;

  it('offers stock and saved ElevenLabs voices and HeyGen clones', () => {
    expect(
      canChangeIntoVoice(
        voice({ externalVoiceId: 'x', provider: VoiceProvider.ELEVENLABS }),
        'brand-1',
      ),
    ).toBe(true);
    expect(
      canChangeIntoVoice(
        voice({
          brandId: 'brand-1',
          isCloned: true,
          provider: VoiceProvider.HEYGEN,
        }),
        'brand-1',
      ),
    ).toBe(true);
  });

  it("leaves out another brand's voice and stock HeyGen voices", () => {
    expect(
      canChangeIntoVoice(
        voice({
          brandId: 'brand-2',
          externalVoiceId: 'x',
          provider: VoiceProvider.ELEVENLABS,
        }),
        'brand-1',
      ),
    ).toBe(false);
    expect(
      canChangeIntoVoice(voice({ provider: VoiceProvider.HEYGEN }), 'brand-1'),
    ).toBe(false);
  });
});

describe('run results', () => {
  it('shows the newest take of a retried version', () => {
    expect(
      groupLatestVersions(
        run([
          version({ billing: 'released', id: 'first', state: 'failed' }),
          version({ id: 'spanish', kind: 'translation', language: 'es' }),
          version({ id: 'second' }),
        ]),
      ),
    ).toMatchObject([
      { lookId: 'maya', versions: [{ id: 'second' }, { id: 'spanish' }] },
    ]);
  });

  it('adds up what was spent and what is held, never what failed', () => {
    expect(
      sumRunCredits(
        run([
          version({ credits: 100 }),
          version({ billing: 'reserved', credits: 30, state: 'submitted' }),
          version({ billing: 'released', credits: 50, state: 'failed' }),
        ]),
      ),
    ).toEqual({ held: 30, spent: 100 });
  });

  it('is live until every version is finished', () => {
    expect(isAdMultiplierRunLive(run([version({ state: 'pending' })]))).toBe(
      true,
    );
    expect(isAdMultiplierRunLive(run([version({ state: 'failed' })]))).toBe(
      false,
    );
  });
});

describe('hasNewReadyVersion', () => {
  const ready = version({ id: 'ready', state: 'ready' });
  const pending = version({ id: 'next', state: 'pending' });

  it('sees a version finish', () => {
    expect(
      hasNewReadyVersion(
        [run([ready, pending])],
        [run([ready, { ...pending, state: 'ready' }])],
      ),
    ).toBe(true);
  });

  it('ignores versions that were ready, are pending or failed', () => {
    expect(
      hasNewReadyVersion(
        [run([ready, pending])],
        [run([ready, { ...pending, state: 'failed' }])],
      ),
    ).toBe(false);
  });
});

it('offers only the models that can edit a video', () => {
  expect(AD_MULTIPLIER_MODELS.map(({ key }) => key).sort()).toEqual(
    [
      MODEL_KEYS.FAL_META_MUSE_VIDEO_2,
      MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
      MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
    ].sort(),
  );
});

describe('voices without an account', () => {
  const voices: AdMultiplierVoice[] = [
    { id: 'eleven', name: 'Maya', source: 'ElevenLabs' },
    { id: 'clone', name: 'Jonas', source: 'HeyGen' },
  ];
  const jonas = { imageId: 'jonas', name: 'Jonas', ownVoiceId: 'clone' };

  it('offers only voices that can run', () => {
    const ids = (hasElevenLabs: boolean, hasHeyGen: boolean) =>
      getUsableVoices(voices, { hasElevenLabs, hasHeyGen }).map(({ id }) => id);

    expect(ids(true, false)).toEqual(['eleven']);
    expect(ids(false, true)).toEqual(['clone']);
    expect(ids(false, false)).toEqual([]);
    expect(getUsableVoices(voices, undefined)).toEqual([]);
  });

  it('names the accounts to connect', () => {
    const missing = (
      hasElevenLabs: boolean,
      hasHeyGen: boolean,
      people = [{ imageId: 'maya', name: 'Maya' }],
    ) => getMissingVoiceSuppliers({ hasElevenLabs, hasHeyGen }, people, voices);

    expect(missing(false, false)).toEqual(['ElevenLabs', 'HeyGen']);
    expect(missing(false, true)).toEqual(['ElevenLabs']);
    expect(missing(true, false)).toEqual([]);
    expect(missing(true, false, [jonas])).toEqual(['HeyGen']);
    expect(missing(true, true, [jonas])).toEqual([]);
  });
});

describe('getPriceBreakdown', () => {
  const quote = (
    plans: Partial<
      Pick<AdMultiplierVersion, 'billingMode' | 'credits' | 'kind' | 'lookId'>
    >[],
  ) => ({
    inputHash: 'a'.repeat(64),
    model: null,
    total: 0,
    versions: plans.map((plan) => {
      const { billingMode, credits, kind, language, lookId } = version(plan);
      return { billingMode, credits, kind, language, lookId };
    }),
  });

  it('adds up to the total, whatever the versions are', () => {
    const plans = [
      {},
      { lookId: 'jonas' },
      { credits: 95, lookId: 'theo' },
      { lookId: 'original' },
      { credits: 58, kind: 'translation' as const },
      { credits: 58, kind: 'translation' as const, lookId: 'jonas' },
    ];

    const parts = getPriceBreakdown(quote(plans));

    expect(parts).toEqual([
      { count: 2, credits: 284, sort: 'newAvatars' },
      { count: 1, credits: 95, sort: 'newAvatars' },
      { count: 1, credits: 284, sort: 'originalEdits' },
      { count: 2, credits: 58, sort: 'languages' },
    ]);
    expect(
      parts.reduce((sum, { count, credits }) => sum + count * credits, 0),
    ).toBe(284 * 3 + 95 + 58 * 2);
  });

  it('leaves out what runs on an own account', () => {
    expect(
      getPriceBreakdown(
        quote([{ billingMode: 'byok', credits: 0, kind: 'translation' }]),
      ),
    ).toEqual([]);
  });
});

describe('the limits of the video', () => {
  const FLASH = MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH;
  const MUSE = MODEL_KEYS.FAL_META_MUSE_VIDEO_2;
  const check = (
    metadata: { duration?: number; height?: number; width?: number },
    modelUsed?: string,
    modelKey?: string,
  ) =>
    checkAdMultiplierVideo(
      { id: 'video-1', metadata, modelUsed } as unknown as IIngredient,
      modelKey,
    );
  const hd = { height: 1280, width: 720 };

  it.each([
    ['takes a clip of 30 seconds', { ...hd, duration: 30 }, undefined],
    ['refuses 45 seconds', { ...hd, duration: 45 }, 'long'],
    ['refuses 2 seconds', { ...hd, duration: 2 }, 'short'],
    ['refuses 480 pixels', { duration: 10, height: 854, width: 480 }, 'small'],
    ['refuses 8K', { duration: 10, height: 4320, width: 7680 }, 'large'],
    ['leaves an unknown size to the API', { duration: 10 }, undefined],
  ])('%s', (_name, metadata, problem) => {
    const result = check(metadata);
    expect(result.problem).toBe(problem);
    expect(result.limits.seconds).toEqual({ max: 30, min: 3 });
    expect(result.limits.sidePx.min).toBe(700);
  });

  it('goes on to Kling 4.0 when the model of the original cannot take it', () => {
    expect(check({ ...hd, duration: 25 }, FLASH).problem).toBeUndefined();
    expect(check({ ...hd, duration: 25 }, FLASH, FLASH).problem).toBe('long');
  });

  it('takes a small video that its own model can edit', () => {
    const small = { duration: 10, height: 854, width: 480 };
    expect(check(small, MUSE).problem).toBeUndefined();
    expect(check(small, undefined, MUSE).problem).toBeUndefined();
  });

  it('only applies when the footage itself changes', () => {
    expect(hasAdMultiplierEdit(select({ languages: ['es'] }))).toBe(false);
    expect(hasAdMultiplierEdit(select({ imageIds: ['maya'] }))).toBe(true);
    expect(
      hasAdMultiplierEdit(
        select({ changes: { product: { instruction: 'a bottle' } } }),
      ),
    ).toBe(true);
  });
});
