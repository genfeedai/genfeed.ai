import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type {
  GenerationSetup,
  GenerationSetupRecommendation,
  GenerationSetupValues,
} from '@genfeedai/contracts/interfaces/studio/generation-setup.interface';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  adoptNewScopeSetup,
  applyGenerationSetupPreset,
  applyGenerationSetupRecommendation,
  buildAgentGenerationSetupScope,
  buildStudioGenerationSetupScope,
  clearGenerationSetupPreset,
  GENERATION_SETUP_STORAGE_KEY,
  GENERATION_SETUP_STORE_VERSION,
  getGenerationSetup,
  getGenerationSetupReasons,
  resetGenerationSetupAll,
  resetGenerationSetupField,
  setGenerationSetupField,
  useGenerationSetupStore,
} from './generation-setup.store';

const DEFAULTS: GenerationSetupValues = {
  aspectRatio: '1:1',
  brandingMode: 'off',
  isPromptEnhanceEnabled: true,
  modelKey: '',
  outputs: 1,
  prioritize: 'balanced' as GenerationSetupValues['prioritize'],
  type: 'image',
};

const SCOPE = 'studio:image';

function readPersisted(): {
  state?: { setupByScope?: unknown };
  version?: number;
} | null {
  const raw = window.localStorage.getItem(GENERATION_SETUP_STORAGE_KEY);
  return raw ? JSON.parse(raw) : null;
}

describe('generation-setup.store', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useGenerationSetupStore.setState({
      reasonsByScope: {},
      setupByScope: {},
    });
  });

  describe('scope key builders', () => {
    it('builds a studio scope from the generate type', () => {
      expect(buildStudioGenerationSetupScope('image')).toBe('studio:image');
      expect(buildStudioGenerationSetupScope('video')).toBe('studio:video');
    });

    it('builds an agent scope from thread id + generation type', () => {
      expect(buildAgentGenerationSetupScope('thread-1', 'video')).toBe(
        'agent:thread-1:video',
      );
    });

    it('falls back to the __new__ placeholder when no thread id exists yet', () => {
      expect(buildAgentGenerationSetupScope(undefined, 'image')).toBe(
        'agent:__new__:image',
      );
      expect(buildAgentGenerationSetupScope(null, 'image')).toBe(
        'agent:__new__:image',
      );
      expect(buildAgentGenerationSetupScope('   ', 'image')).toBe(
        'agent:__new__:image',
      );
    });
  });

  describe('getGenerationSetup', () => {
    it('seeds an agent-owned setup from defaults for an unknown scope', () => {
      const setup = getGenerationSetup(SCOPE, DEFAULTS);

      expect(setup.values).toEqual(DEFAULTS);
      expect(setup.sources).toEqual({});
      expect(setup.presetId).toBeUndefined();
    });

    it('does not create a store entry as a side effect of reading', () => {
      getGenerationSetup(SCOPE, DEFAULTS);

      expect(
        useGenerationSetupStore.getState().setupByScope[SCOPE],
      ).toBeUndefined();
    });
  });

  describe('setField', () => {
    it('marks the field user-owned and stores the value', () => {
      setGenerationSetupField(SCOPE, 'aspectRatio', '16:9', DEFAULTS);

      const setup = getGenerationSetup(SCOPE, DEFAULTS);
      expect(setup.values.aspectRatio).toBe('16:9');
      expect(setup.sources.aspectRatio).toBe('user');
    });

    it('clears a pinned preset on divergence, even when the value is unchanged', () => {
      applyGenerationSetupPreset(
        SCOPE,
        'preset-1',
        { aspectRatio: '16:9', outputs: 4 },
        DEFAULTS,
      );

      setGenerationSetupField(SCOPE, 'aspectRatio', '16:9', DEFAULTS);

      const setup = getGenerationSetup(SCOPE, DEFAULTS);
      expect(setup.presetId).toBeUndefined();
      expect(setup.sources.aspectRatio).toBe('user');
      // The other preset-sourced field is untouched by the unrelated edit.
      expect(setup.sources.outputs).toBe('preset');
    });

    it('never touches other fields', () => {
      setGenerationSetupField(SCOPE, 'outputs', 4, DEFAULTS);

      const setup = getGenerationSetup(SCOPE, DEFAULTS);
      expect(setup.sources.aspectRatio).toBeUndefined();
      expect(setup.values.aspectRatio).toBe(DEFAULTS.aspectRatio);
    });
  });

  describe('applyRecommendation', () => {
    function recommendation(
      values: Partial<GenerationSetupValues>,
      reasons: Partial<Record<keyof GenerationSetupValues, string>> = {},
    ): GenerationSetupRecommendation {
      return { reasons, values };
    }

    it('writes agent-owned fields and records a reason', () => {
      applyGenerationSetupRecommendation(
        SCOPE,
        recommendation(
          { aspectRatio: '9:16' },
          { aspectRatio: 'Matches your "story" prompt' },
        ),
        DEFAULTS,
      );

      const setup = getGenerationSetup(SCOPE, DEFAULTS);
      expect(setup.values.aspectRatio).toBe('9:16');
      expect(setup.sources.aspectRatio).toBe('agent');
      expect(getGenerationSetupReasons(SCOPE).aspectRatio).toBe(
        'Matches your "story" prompt',
      );
    });

    it('never overwrites a user-sourced field', () => {
      setGenerationSetupField(SCOPE, 'aspectRatio', '1:1', DEFAULTS);

      applyGenerationSetupRecommendation(
        SCOPE,
        recommendation(
          { aspectRatio: '9:16' },
          { aspectRatio: 'Matches your "story" prompt' },
        ),
        DEFAULTS,
      );

      const setup = getGenerationSetup(SCOPE, DEFAULTS);
      expect(setup.values.aspectRatio).toBe('1:1');
      expect(setup.sources.aspectRatio).toBe('user');
      expect(getGenerationSetupReasons(SCOPE).aspectRatio).toBeUndefined();
    });

    it('never overwrites a preset-sourced field', () => {
      applyGenerationSetupPreset(
        SCOPE,
        'preset-1',
        { aspectRatio: '1:1' },
        DEFAULTS,
      );

      applyGenerationSetupRecommendation(
        SCOPE,
        recommendation({ aspectRatio: '9:16' }, { aspectRatio: 'reason' }),
        DEFAULTS,
      );

      const setup = getGenerationSetup(SCOPE, DEFAULTS);
      expect(setup.values.aspectRatio).toBe('1:1');
      expect(setup.sources.aspectRatio).toBe('preset');
    });

    it('is a full no-op while a preset is pinned, even for fields the preset never covered', () => {
      applyGenerationSetupPreset(
        SCOPE,
        'preset-1',
        { aspectRatio: '1:1' },
        DEFAULTS,
      );

      applyGenerationSetupRecommendation(
        SCOPE,
        recommendation({ outputs: 4 }, { outputs: 'reason' }),
        DEFAULTS,
      );

      const setup = getGenerationSetup(SCOPE, DEFAULTS);
      expect(setup.presetId).toBe('preset-1');
      expect(setup.values.outputs).toBe(DEFAULTS.outputs);
      expect(setup.sources.outputs).toBeUndefined();
      expect(getGenerationSetupReasons(SCOPE).outputs).toBeUndefined();
    });

    it('replaces stale reasons from a prior recommendation pass instead of merging them', () => {
      applyGenerationSetupRecommendation(
        SCOPE,
        recommendation(
          { aspectRatio: '9:16' },
          { aspectRatio: 'first reason' },
        ),
        DEFAULTS,
      );
      applyGenerationSetupRecommendation(
        SCOPE,
        recommendation({ outputs: 4 }, { outputs: 'second reason' }),
        DEFAULTS,
      );

      expect(getGenerationSetupReasons(SCOPE)).toEqual({
        outputs: 'second reason',
      });
    });

    it('ignores undefined values in the recommendation payload', () => {
      applyGenerationSetupRecommendation(
        SCOPE,
        recommendation({ aspectRatio: undefined }, {}),
        DEFAULTS,
      );

      expect(
        useGenerationSetupStore.getState().setupByScope[SCOPE],
      ).toBeUndefined();
    });
  });

  describe('applyPreset', () => {
    it('pins the preset id and marks every covered field preset-sourced', () => {
      applyGenerationSetupPreset(
        SCOPE,
        'preset-1',
        { aspectRatio: '16:9', outputs: 4 },
        DEFAULTS,
      );

      const setup = getGenerationSetup(SCOPE, DEFAULTS);
      expect(setup.presetId).toBe('preset-1');
      expect(setup.sources.aspectRatio).toBe('preset');
      expect(setup.sources.outputs).toBe('preset');
      expect(setup.values.aspectRatio).toBe('16:9');
      expect(setup.values.outputs).toBe(4);
    });

    it('replaces a previously pinned preset outright', () => {
      applyGenerationSetupPreset(
        SCOPE,
        'preset-1',
        { aspectRatio: '16:9' },
        DEFAULTS,
      );
      applyGenerationSetupPreset(SCOPE, 'preset-2', { outputs: 4 }, DEFAULTS);

      const setup = getGenerationSetup(SCOPE, DEFAULTS);
      expect(setup.presetId).toBe('preset-2');
      // Field ownership from the prior preset persists (values were merged),
      // but the pin id itself only ever names the latest preset applied.
      expect(setup.sources.aspectRatio).toBe('preset');
      expect(setup.sources.outputs).toBe('preset');
    });
  });

  describe('resetField', () => {
    it('returns a single field to agent ownership', () => {
      setGenerationSetupField(SCOPE, 'aspectRatio', '16:9', DEFAULTS);
      setGenerationSetupField(SCOPE, 'outputs', 4, DEFAULTS);

      resetGenerationSetupField(SCOPE, 'aspectRatio', DEFAULTS);

      const setup = getGenerationSetup(SCOPE, DEFAULTS);
      expect(setup.sources.aspectRatio).toBeUndefined();
      expect(setup.sources.outputs).toBe('user');
      // Values are left as-is; the caller re-runs recommendation to refill.
      expect(setup.values.aspectRatio).toBe('16:9');
    });

    it('releases a pinned preset even when resetting an unrelated field', () => {
      applyGenerationSetupPreset(
        SCOPE,
        'preset-1',
        { aspectRatio: '16:9', outputs: 4 },
        DEFAULTS,
      );

      resetGenerationSetupField(SCOPE, 'outputs', DEFAULTS);

      const setup = getGenerationSetup(SCOPE, DEFAULTS);
      expect(setup.presetId).toBeUndefined();
      expect(setup.sources.outputs).toBeUndefined();
      expect(setup.sources.aspectRatio).toBe('preset');
    });

    it('is a no-op for an already agent-owned field with no preset pinned', () => {
      resetGenerationSetupField(SCOPE, 'aspectRatio', DEFAULTS);

      expect(
        useGenerationSetupStore.getState().setupByScope[SCOPE],
      ).toBeUndefined();
    });
  });

  describe('resetAll', () => {
    it('returns every field to agent ownership while preserving the last values', () => {
      setGenerationSetupField(SCOPE, 'aspectRatio', '16:9', DEFAULTS);
      applyGenerationSetupPreset(SCOPE, 'preset-1', { outputs: 4 }, DEFAULTS);
      applyGenerationSetupRecommendation(
        SCOPE,
        { reasons: { modelKey: 'Auto-routes' }, values: { modelKey: '' } },
        DEFAULTS,
      );

      resetGenerationSetupAll(SCOPE, DEFAULTS);

      const setup = getGenerationSetup(SCOPE, DEFAULTS);
      expect(setup.sources).toEqual({});
      expect(setup.presetId).toBeUndefined();
      expect(setup.values.aspectRatio).toBe('16:9');
      expect(setup.values.outputs).toBe(4);
      expect(getGenerationSetupReasons(SCOPE)).toEqual({});
    });
  });

  describe('clearPreset', () => {
    it('drops the pin without touching field sources or values', () => {
      applyGenerationSetupPreset(
        SCOPE,
        'preset-1',
        { aspectRatio: '16:9' },
        DEFAULTS,
      );

      clearGenerationSetupPreset(SCOPE);

      const setup = getGenerationSetup(SCOPE, DEFAULTS);
      expect(setup.presetId).toBeUndefined();
      expect(setup.sources.aspectRatio).toBe('preset');
      expect(setup.values.aspectRatio).toBe('16:9');
    });

    it('is a no-op for a scope with no pinned preset', () => {
      clearGenerationSetupPreset(SCOPE);

      expect(
        useGenerationSetupStore.getState().setupByScope[SCOPE],
      ).toBeUndefined();
    });
  });

  describe('adoptNewScopeSetup', () => {
    const FROM_SCOPE = 'agent:__new__:image';
    const TO_SCOPE = 'agent:thread-1:image';

    it('moves the source scope onto the destination and consumes the placeholder', () => {
      setGenerationSetupField(FROM_SCOPE, 'aspectRatio', '16:9', DEFAULTS);

      adoptNewScopeSetup(FROM_SCOPE, TO_SCOPE);

      expect(getGenerationSetup(TO_SCOPE, DEFAULTS).values.aspectRatio).toBe(
        '16:9',
      );
      // A lock left on the placeholder would leak into the next new chat.
      expect(
        useGenerationSetupStore.getState().setupByScope[FROM_SCOPE],
      ).toBeUndefined();
    });

    it('never overwrites a destination scope that already has an entry', () => {
      setGenerationSetupField(FROM_SCOPE, 'aspectRatio', '16:9', DEFAULTS);
      setGenerationSetupField(TO_SCOPE, 'aspectRatio', '1:1', DEFAULTS);

      adoptNewScopeSetup(FROM_SCOPE, TO_SCOPE);

      expect(getGenerationSetup(TO_SCOPE, DEFAULTS).values.aspectRatio).toBe(
        '1:1',
      );
      expect(
        useGenerationSetupStore.getState().setupByScope[FROM_SCOPE],
      ).toBeUndefined();
    });

    it('is a no-op when the source scope has never been written', () => {
      adoptNewScopeSetup(FROM_SCOPE, TO_SCOPE);

      expect(
        useGenerationSetupStore.getState().setupByScope[TO_SCOPE],
      ).toBeUndefined();
    });

    it('is a no-op when the scopes are identical or empty', () => {
      setGenerationSetupField(FROM_SCOPE, 'aspectRatio', '16:9', DEFAULTS);

      adoptNewScopeSetup(FROM_SCOPE, FROM_SCOPE);
      adoptNewScopeSetup('', TO_SCOPE);
      adoptNewScopeSetup(FROM_SCOPE, '');

      expect(
        useGenerationSetupStore.getState().setupByScope[TO_SCOPE],
      ).toBeUndefined();
    });
  });

  describe('persistence', () => {
    it('drops persisted __new__ placeholders when migrating older state', async () => {
      const setup: GenerationSetup = {
        sources: { modelKey: 'user' },
        values: DEFAULTS,
      };
      const migrate = useGenerationSetupStore.persist.getOptions().migrate;

      expect(
        await migrate?.(
          {
            setupByScope: {
              'agent:__new__:image': setup,
              'agent:thread-1:image': setup,
              [SCOPE]: setup,
            },
          },
          1,
        ),
      ).toEqual({
        setupByScope: {
          'agent:thread-1:image': setup,
          [SCOPE]: { ...setup, sources: {} },
        },
      });
    });

    it('releases the Auto that Studio stored as a pick, and keeps a real pick', async () => {
      const picked: GenerationSetup = {
        sources: { modelKey: 'user', outputs: 'user' },
        values: { ...DEFAULTS, modelKey: 'studio/picked' },
      };
      const auto: GenerationSetup = {
        sources: { modelKey: 'user', outputs: 'user' },
        values: { ...DEFAULTS, modelKey: '' },
      };
      const migrate = useGenerationSetupStore.persist.getOptions().migrate;

      expect(
        await migrate?.(
          { setupByScope: { 'studio:image': auto, 'studio:video': picked } },
          3,
        ),
      ).toEqual({
        setupByScope: {
          'studio:image': { ...auto, sources: { outputs: 'user' } },
          'studio:video': picked,
        },
      });
    });

    it('returns a never-chosen square avatar to portrait 1080p, and only once', async () => {
      const avatar: GenerationSetup = {
        sources: { aspectRatio: 'user', outputs: 'user' },
        values: { ...DEFAULTS, resolution: '1K', type: 'avatar' },
      };
      const image: GenerationSetup = {
        sources: { aspectRatio: 'user' },
        values: DEFAULTS,
      };
      const setupByScope = { 'studio:avatar': avatar, 'studio:image': image };
      const migrate = useGenerationSetupStore.persist.getOptions().migrate;

      expect(await migrate?.({ setupByScope }, 4)).toEqual({
        setupByScope: {
          'studio:avatar': {
            sources: { outputs: 'user' },
            values: {
              ...avatar.values,
              aspectRatio: '9:16',
              resolution: '1080p',
            },
          },
          'studio:image': image,
        },
      });
      expect(await migrate?.({ setupByScope }, 5)).toEqual({ setupByScope });
    });

    it('backfills brandingMode to off for a scope that relied on enhance-off to suppress branding (#4676)', async () => {
      const staleBrandOn: GenerationSetup = {
        sources: {},
        values: {
          ...DEFAULTS,
          brandingMode: 'brand',
          isPromptEnhanceEnabled: false,
        },
      };
      const alreadyOff: GenerationSetup = {
        sources: {},
        values: {
          ...DEFAULTS,
          brandingMode: 'off',
          isPromptEnhanceEnabled: false,
        },
      };
      const enabledAndOn: GenerationSetup = {
        sources: {},
        values: {
          ...DEFAULTS,
          brandingMode: 'brand',
          isPromptEnhanceEnabled: true,
        },
      };
      const migrate = useGenerationSetupStore.persist.getOptions().migrate;

      const migrated = await migrate?.(
        {
          setupByScope: {
            'studio:image': staleBrandOn,
            'studio:music': alreadyOff,
            'studio:video': enabledAndOn,
          },
        },
        2,
      );

      const setupByScope = (
        migrated as { setupByScope: Record<string, GenerationSetup> }
      ).setupByScope;
      expect(setupByScope['studio:image']?.values.brandingMode).toBe('off');
      expect(setupByScope['studio:music']?.values.brandingMode).toBe('off');
      // Enhance was on, so brandingMode reflects a real user choice — untouched.
      expect(setupByScope['studio:video']?.values.brandingMode).toBe('brand');
    });

    it('keeps the subject and action of a shot out of storage', () => {
      setGenerationSetupField(SCOPE, 'subject', 'a courier', DEFAULTS);
      setGenerationSetupField(SCOPE, 'action', 'walking', DEFAULTS);
      setGenerationSetupField(SCOPE, 'aspectRatio', '9:16', DEFAULTS);

      expect(getGenerationSetup(SCOPE, DEFAULTS).values.subject).toBe(
        'a courier',
      );
      const persistedScopes = readPersisted()?.state?.setupByScope as Record<
        string,
        GenerationSetup
      >;
      const stored = persistedScopes[SCOPE];
      expect(stored.values).not.toHaveProperty('subject');
      expect(stored.values).not.toHaveProperty('action');
      expect(stored.sources).not.toHaveProperty('subject');
      expect(stored.values.aspectRatio).toBe('9:16');
    });

    it('keeps the headline out of storage but remembers the logo switch', () => {
      setGenerationSetupField(SCOPE, 'brandLayerHeadline', 'Hi', DEFAULTS);
      setGenerationSetupField(SCOPE, 'brandLayerLogo', true, DEFAULTS);

      const persistedScopes = readPersisted()?.state?.setupByScope as Record<
        string,
        GenerationSetup
      >;
      const stored = persistedScopes[SCOPE];
      expect(stored.values).not.toHaveProperty('brandLayerHeadline');
      expect(stored.sources).not.toHaveProperty('brandLayerHeadline');
      expect(stored.values.brandLayerLogo).toBe(true);
    });

    it('persists setupByScope only, never the runtime-only reasons', () => {
      applyGenerationSetupRecommendation(
        SCOPE,
        { reasons: { aspectRatio: 'reason' }, values: { aspectRatio: '9:16' } },
        DEFAULTS,
      );

      const persisted = readPersisted();
      expect(persisted?.version).toBe(GENERATION_SETUP_STORE_VERSION);
      expect(persisted?.state?.setupByScope).toBeDefined();
      expect(persisted?.state).not.toHaveProperty('reasonsByScope');
    });
  });
});

describe('music normalization without a mounted Output tab', () => {
  const scope = 'studio:music';
  const defaults: GenerationSetupValues = { ...DEFAULTS, type: 'music' };
  beforeEach(() => {
    window.localStorage.clear();
    useGenerationSetupStore.setState({ setupByScope: {}, reasonsByScope: {} });
  });

  describe('a result choice and an exact model', () => {
    const read = () => getGenerationSetup(SCOPE, DEFAULTS);
    const write = (key: 'modelChoice' | 'modelKey', value: string) =>
      setGenerationSetupField(SCOPE, key, value, DEFAULTS);

    it('lets a choice replace an exact model', () => {
      write('modelKey', 'maker/exact');
      write('modelChoice', 'hd');
      expect(read().values).toMatchObject({ modelChoice: 'hd', modelKey: '' });
      expect(read().sources).toEqual({ modelChoice: 'user' });
    });

    it.each(['maker/exact', ''])(
      'lets the model pick %o replace a choice',
      (modelKey) => {
        write('modelChoice', 'hd');
        write('modelKey', modelKey);
        expect(read().values.modelKey).toBe(modelKey);
        expect(read().values.modelChoice).toBeUndefined();
        expect(read().sources).toEqual({ modelKey: 'user' });
      },
    );

    it('lets a preset that names a model replace a choice', () => {
      write('modelChoice', 'hd');
      applyGenerationSetupPreset(
        SCOPE,
        'preset-1',
        { modelKey: 'maker/preset' },
        DEFAULTS,
      );
      expect(read().values.modelKey).toBe('maker/preset');
      expect(read().values.modelChoice).toBeUndefined();
    });

    it('keeps a choice when the agent recommends a model', () => {
      write('modelChoice', 'hd');
      applyGenerationSetupRecommendation(
        SCOPE,
        { reasons: {}, values: { modelKey: 'maker/agent', outputs: 2 } },
        DEFAULTS,
      );
      expect(read().values).toMatchObject({
        modelChoice: 'hd',
        modelKey: '',
        outputs: 2,
      });
    });

    it('drops a choice when the model is reset', () => {
      write('modelChoice', 'hd');
      resetGenerationSetupField(SCOPE, 'modelKey', DEFAULTS);
      expect(read().values.modelChoice).toBeUndefined();
      expect(read().sources).toEqual({});
    });
  });

  it('normalizes model switches and preserves sources', () => {
    applyGenerationSetupPreset(
      scope,
      'vocal',
      {
        modelKey: MODEL_KEYS.FAL_ELEVENLABS_MUSIC,
        duration: 90,
        lyrics: 'verse',
      },
      defaults,
    );
    setGenerationSetupField(
      scope,
      'modelKey',
      MODEL_KEYS.REPLICATE_META_MUSICGEN,
      defaults,
    );
    expect(getGenerationSetup(scope, defaults)).toMatchObject({
      sources: { modelKey: 'user', duration: 'preset', lyrics: 'preset' },
      values: { duration: 30, instrumental: true, lyrics: undefined },
    });
    setGenerationSetupField(
      scope,
      'modelKey',
      MODEL_KEYS.FAL_LYRIA3_PRO,
      defaults,
    );
    expect(getGenerationSetup(scope, defaults).values.duration).toBeUndefined();
  });

  it('normalizes recommendations and reset boundaries', () => {
    applyGenerationSetupRecommendation(
      scope,
      {
        reasons: {},
        values: {
          modelKey: MODEL_KEYS.REPLICATE_META_MUSICGEN,
          duration: 90,
          lyrics: 'verse',
        },
      },
      defaults,
    );
    expect(getGenerationSetup(scope, defaults).values).toMatchObject({
      duration: 30,
      lyrics: undefined,
      instrumental: true,
    });
    resetGenerationSetupAll(scope, defaults);
    expect(getGenerationSetup(scope, defaults)).toMatchObject({
      sources: {},
      values: { duration: 30, lyrics: undefined, instrumental: true },
    });
  });

  it('applies a restored model and lyrics atomically, including explicit clears', () => {
    setGenerationSetupField(
      scope,
      'modelKey',
      MODEL_KEYS.REPLICATE_META_MUSICGEN,
      defaults,
    );
    useGenerationSetupStore.getState().patchMusicFields(
      scope,
      {
        lyrics: 'restored verse',
        instrumental: false,
        modelKey: MODEL_KEYS.FAL_ELEVENLABS_MUSIC,
        duration: 90,
      },
      defaults,
    );
    expect(getGenerationSetup(scope, defaults).values).toMatchObject({
      duration: 90,
      lyrics: 'restored verse',
      instrumental: false,
    });
    useGenerationSetupStore.getState().patchMusicFields(
      scope,
      {
        modelKey: 'auto',
        lyrics: undefined,
        duration: undefined,
        instrumental: undefined,
      },
      defaults,
    );
    expect(getGenerationSetup(scope, defaults).values).toMatchObject({
      duration: undefined,
      lyrics: undefined,
      instrumental: undefined,
    });
  });

  it('normalizes same-version hydration and pure reads', async () => {
    const stale = {
      sources: { duration: 'user' },
      values: {
        ...defaults,
        modelKey: MODEL_KEYS.MUREKA_V9,
        duration: 90,
        instrumental: true,
        lyrics: 'stale',
      },
    };
    window.localStorage.setItem(
      GENERATION_SETUP_STORAGE_KEY,
      JSON.stringify({
        state: { setupByScope: { [scope]: stale } },
        version: GENERATION_SETUP_STORE_VERSION,
      }),
    );
    await useGenerationSetupStore.persist.rehydrate();
    expect(
      useGenerationSetupStore.getState().setupByScope[scope],
    ).toMatchObject({
      sources: { duration: 'user' },
      values: { duration: undefined, instrumental: true, lyrics: undefined },
    });
  });
  it('keeps automatic undefined clears out of user provenance and preserves preset pins', () => {
    applyGenerationSetupPreset(
      scope,
      'lyria',
      { modelKey: MODEL_KEYS.FAL_LYRIA3_PRO, duration: 90 },
      defaults,
    );
    const before = getGenerationSetup(scope, defaults);
    useGenerationSetupStore
      .getState()
      .patchMusicFields(
        scope,
        { duration: undefined, lyrics: undefined },
        defaults,
      );
    expect(getGenerationSetup(scope, defaults)).toMatchObject({
      presetId: 'lyria',
      sources: before.sources,
    });
    expect(getGenerationSetup(scope, defaults).sources.lyrics).toBeUndefined();
    useGenerationSetupStore
      .getState()
      .patchMusicFields(
        scope,
        { lyrics: 'new verse ', duration: undefined },
        defaults,
      );
    expect(getGenerationSetup(scope, defaults)).toMatchObject({
      presetId: undefined,
      sources: { lyrics: 'user', duration: 'preset' },
      values: { lyrics: 'new verse ' },
    });
  });
});
