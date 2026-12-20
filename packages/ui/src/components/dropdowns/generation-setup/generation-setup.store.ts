import {
  DEFAULT_AVATAR_VIDEO_ASPECT_RATIO,
  HEYGEN_AVATAR_6_DEFAULT_RESOLUTION,
  normalizeMusicSettings,
} from '@genfeedai/contracts/constants';
/**
 * Shared Unified Generation Setup store. One scope-keyed map backs both the
 * Studio composer and the agent composer so a single `GenerationSetupPopover`
 * can serve either surface — the caller only supplies a scope key and a set
 * of field defaults (this package stays product-agnostic and never imports
 * Studio's default-settings util).
 *
 * Provenance model: `sources[key]` is unset while the agent owns a field, and
 * becomes `'user'` or `'preset'` once something more specific has decided it.
 * `applyRecommendation` only ever writes fields the agent still owns, and a
 * pinned `presetId` freezes recomposition entirely until the caller clears it.
 *
 * Pattern-matched against the retired agent-preferred-model.store (scope-keyed
 * map, standalone read/write wrappers, adopt-new-scope helper — superseded by
 * this store) and apps/web/src/store/brand-interview-draft.store.ts (zustand
 * `persist`, scope map, `partialize`).
 */
import type {
  GenerationSetup,
  GenerationSetupFieldKey,
  GenerationSetupRecommendation,
  GenerationSetupType,
  GenerationSetupValues,
} from '@genfeedai/contracts/interfaces/studio/generation-setup.interface';
import type { StudioPlaygroundType } from '@genfeedai/contracts/interfaces/studio/studio-playground.interface';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** Studio scope key: one setup per generate type, e.g. `studio:image`. */
export function buildStudioGenerationSetupScope(
  type: StudioPlaygroundType,
): string {
  return `studio:${type}`;
}

const NEW_AGENT_THREAD_SCOPE = '__new__';

/**
 * Agent scope key: one setup per thread + generation type. A thread that has
 * not been created yet uses the `__new__` placeholder, mirroring
 * `resolveGenerationScopeKey` in agent-preferred-model.store.ts.
 */
export function buildAgentGenerationSetupScope(
  threadId: string | null | undefined,
  generationType: GenerationSetupType,
): string {
  const thread = threadId?.trim() || NEW_AGENT_THREAD_SCOPE;
  return `agent:${thread}:${generationType}`;
}

function isNewAgentThreadScope(scope: string): boolean {
  return scope.startsWith(`agent:${NEW_AGENT_THREAD_SCOPE}:`);
}

export function normalizeGenerationSetupValues(
  values: GenerationSetupValues,
): GenerationSetupValues {
  if (values.type !== 'music') return values;
  const normalized = normalizeMusicSettings(values.modelKey, values);
  if (
    normalized.duration === values.duration &&
    normalized.instrumental === values.instrumental &&
    normalized.lyrics === values.lyrics
  )
    return values;
  return { ...values, ...normalized };
}

function normalizeSetup(setup: GenerationSetup): GenerationSetup {
  const values = normalizeGenerationSetupValues(setup.values);
  return values === setup.values ? setup : { ...setup, values };
}

function normalizeSetupMap(
  setups: Record<string, GenerationSetup>,
): Record<string, GenerationSetup> {
  return Object.fromEntries(
    Object.entries(setups).map(([scope, setup]) => [
      scope,
      normalizeSetup(setup),
    ]),
  );
}

function createEmptyGenerationSetup(
  defaults: GenerationSetupValues,
): GenerationSetup {
  return {
    sources: {},
    values: normalizeGenerationSetupValues({ ...defaults }),
  };
}

function getOrCreateSetup(
  setupByScope: Record<string, GenerationSetup>,
  scope: string,
  defaults: GenerationSetupValues,
): GenerationSetup {
  return normalizeSetup(
    setupByScope[scope] ?? createEmptyGenerationSetup(defaults),
  );
}

/**
 * A result choice (Draft, HD) and an exact model answer the same question, so
 * a setup holds only one of them: writing one releases the other.
 */
function withOneModelPick(
  setup: GenerationSetup,
  patch: Partial<GenerationSetupValues>,
): GenerationSetup {
  const {
    modelChoice: choiceSource,
    modelKey: keySource,
    ...sources
  } = setup.sources;
  if (patch.modelChoice) {
    return {
      ...setup,
      sources: choiceSource
        ? { ...sources, modelChoice: choiceSource }
        : sources,
      values: { ...setup.values, modelKey: '' },
    };
  }
  if (patch.modelKey === undefined) {
    return setup;
  }
  const { modelChoice: _modelChoice, ...values } = setup.values;
  return {
    ...setup,
    sources: keySource ? { ...sources, modelKey: keySource } : sources,
    values,
  };
}

export interface GenerationSetupState {
  /** Persisted. */
  setupByScope: Record<string, GenerationSetup>;
  /**
   * Runtime-only "why" copy for the fields the agent currently owns. Never
   * persisted — a stale reason surviving a reload with no fresh
   * recommendation behind it would be misleading.
   */
  reasonsByScope: Record<
    string,
    Partial<Record<GenerationSetupFieldKey, string>>
  >;

  patchMusicFields: (
    scope: string,
    patch: Partial<GenerationSetupValues>,
    defaults: GenerationSetupValues,
  ) => void;
  setField: <K extends GenerationSetupFieldKey>(
    scope: string,
    key: K,
    value: GenerationSetupValues[K],
    defaults: GenerationSetupValues,
  ) => void;
  applyRecommendation: (
    scope: string,
    recommendation: GenerationSetupRecommendation,
    defaults: GenerationSetupValues,
  ) => void;
  applyPreset: (
    scope: string,
    presetId: string,
    values: Partial<GenerationSetupValues>,
    defaults: GenerationSetupValues,
  ) => void;
  resetField: (
    scope: string,
    key: GenerationSetupFieldKey,
    defaults: GenerationSetupValues,
  ) => void;
  resetAll: (scope: string, defaults: GenerationSetupValues) => void;
  clearPreset: (scope: string) => void;
}

export const GENERATION_SETUP_STORAGE_KEY = 'genfeed-generation-setup';
export const GENERATION_SETUP_STORE_VERSION = 5;

/**
 * #4676: before the Studio bridge decoupled `brandingMode` from
 * `isPromptEnhanceEnabled`, a scope with enhance off ran with branding
 * effectively off regardless of its stored `brandingMode`. Without this,
 * a persisted `{ brandingMode: 'brand', isPromptEnhanceEnabled: false }`
 * scope would silently start applying branding once the collapse is gone.
 * One-time correction on the v2 → v3 transition, not an ongoing rule — a
 * later explicit "Brand voice on" is never overridden by this again.
 */
function backfillBrandingModeForDisabledEnhancement(
  setupByScope: Record<string, GenerationSetup>,
): Record<string, GenerationSetup> {
  return Object.fromEntries(
    Object.entries(setupByScope).map(([scope, setup]) => {
      if (
        setup.values.isPromptEnhanceEnabled !== false ||
        setup.values.brandingMode !== 'brand'
      ) {
        return [scope, setup];
      }
      return [
        scope,
        { ...setup, values: { ...setup.values, brandingMode: 'off' } },
      ];
    }),
  );
}

/**
 * Studio used to mark its own switch to Auto as the user's pick. That stored
 * Auto must not hide a saved default model, so it goes back to unchosen.
 */
function releaseStudioAutoModel(
  setupByScope: Record<string, GenerationSetup>,
): Record<string, GenerationSetup> {
  return Object.fromEntries(
    Object.entries(setupByScope).map(([scope, setup]) => {
      if (!scope.startsWith('studio:') || setup.values.modelKey) {
        return [scope, setup];
      }
      const { modelKey: _modelKey, ...sources } = setup.sources;
      return [scope, { ...setup, sources }];
    }),
  );
}

/**
 * Studio stored a square format and an image resolution for avatars before
 * either could be chosen; every avatar video was portrait 1080p. Reset them so
 * the first video after the picker arrives keeps the format it always had.
 */
function resetUnchosenAvatarFormat(
  setupByScope: Record<string, GenerationSetup>,
): Record<string, GenerationSetup> {
  const scope = buildStudioGenerationSetupScope('avatar');
  const setup = setupByScope[scope];
  if (!setup) return setupByScope;
  const {
    aspectRatio: _aspectRatio,
    resolution: _resolution,
    ...sources
  } = setup.sources;
  return {
    ...setupByScope,
    [scope]: {
      ...setup,
      sources,
      values: {
        ...setup.values,
        aspectRatio: DEFAULT_AVATAR_VIDEO_ASPECT_RATIO,
        resolution: HEYGEN_AVATAR_6_DEFAULT_RESOLUTION,
      },
    },
  };
}

/**
 * Subject, action and headline describe one shot, so they stay in memory and
 * are never written to storage: a reload must not add last session's subject to
 * the next generation, or print its headline over it.
 */
function withoutPerShotFields(
  setupByScope: Record<string, GenerationSetup>,
): Record<string, GenerationSetup> {
  return Object.fromEntries(
    Object.entries(setupByScope).map(([scope, setup]) => {
      const { action, brandLayerHeadline, subject, ...values } = setup.values;
      const {
        action: actionSource,
        brandLayerHeadline: brandLayerHeadlineSource,
        subject: subjectSource,
        ...sources
      } = setup.sources;
      return [scope, { ...setup, sources, values }];
    }),
  );
}

export const useGenerationSetupStore = create<GenerationSetupState>()(
  persist(
    (setState, get) => {
      const set = (patch: Partial<GenerationSetupState>) =>
        setState({
          ...patch,
          ...(patch.setupByScope
            ? { setupByScope: normalizeSetupMap(patch.setupByScope) }
            : {}),
        });
      return {
        reasonsByScope: {},
        setupByScope: {},

        patchMusicFields: (scope, patch, defaults) => {
          const current = getOrCreateSetup(get().setupByScope, scope, defaults);
          const sources = { ...current.sources };
          let hasDefinedEdit = false;
          for (const key of Object.keys(patch) as GenerationSetupFieldKey[]) {
            if (patch[key] !== undefined) {
              sources[key] = 'user';
              hasDefinedEdit = true;
            }
          }
          set({
            setupByScope: {
              ...get().setupByScope,
              [scope]: withOneModelPick(
                {
                  presetId: hasDefinedEdit ? undefined : current.presetId,
                  sources,
                  values: { ...current.values, ...patch },
                },
                patch,
              ),
            },
          });
        },
        setField: (scope, key, value, defaults) => {
          const current = getOrCreateSetup(get().setupByScope, scope, defaults);
          const hadPreset = Boolean(current.presetId);
          // A field the operator hand-picks is sticky and, if a preset is
          // pinned, diverges the setup from that preset — the pin is released
          // so subsequent edits are plain user edits, not a half-applied preset.
          const next = withOneModelPick(
            {
              presetId: hadPreset ? undefined : current.presetId,
              sources: { ...current.sources, [key]: 'user' },
              values: { ...current.values, [key]: value },
            },
            { [key]: value },
          );

          set({
            setupByScope: { ...get().setupByScope, [scope]: next },
          });
        },

        applyRecommendation: (scope, recommendation, defaults) => {
          const current = getOrCreateSetup(get().setupByScope, scope, defaults);

          // A pinned preset freezes recomposition entirely — the agent does not
          // get to partially rewrite a setup the operator explicitly saved.
          if (current.presetId) {
            return;
          }

          const nextValues = { ...current.values };
          const nextSources = { ...current.sources };
          const nextReasons: Partial<Record<GenerationSetupFieldKey, string>> =
            {};
          let didChange = false;

          for (const key of Object.keys(
            recommendation.values,
          ) as GenerationSetupFieldKey[]) {
            const source = current.sources[key];
            if (source === 'user' || source === 'preset') {
              continue;
            }
            if (key === 'modelKey' && current.values.modelChoice) {
              continue;
            }

            const value = recommendation.values[key];
            if (value === undefined) {
              continue;
            }

            (nextValues as Record<GenerationSetupFieldKey, unknown>)[key] =
              value;
            nextSources[key] = 'agent';
            const reason = recommendation.reasons[key];
            if (reason) {
              nextReasons[key] = reason;
            }
            didChange = true;
          }

          if (!didChange) {
            return;
          }

          set({
            reasonsByScope: { ...get().reasonsByScope, [scope]: nextReasons },
            setupByScope: {
              ...get().setupByScope,
              [scope]: { ...current, sources: nextSources, values: nextValues },
            },
          });
        },

        applyPreset: (scope, presetId, values, defaults) => {
          const current = getOrCreateSetup(get().setupByScope, scope, defaults);
          const nextValues = { ...current.values, ...values };
          const nextSources = { ...current.sources };

          for (const key of Object.keys(values) as GenerationSetupFieldKey[]) {
            nextSources[key] = 'preset';
          }

          set({
            setupByScope: {
              ...get().setupByScope,
              [scope]: withOneModelPick(
                { presetId, sources: nextSources, values: nextValues },
                values,
              ),
            },
          });
        },

        resetField: (scope, key, defaults) => {
          const current = getOrCreateSetup(get().setupByScope, scope, defaults);
          // Back to the default model also drops the result choice.
          const hasChoiceToDrop =
            key === 'modelKey' && Boolean(current.values.modelChoice);
          if (
            !(key in current.sources) &&
            !current.presetId &&
            !hasChoiceToDrop
          ) {
            return;
          }

          const nextSources = { ...current.sources };
          const nextValues = { ...current.values };
          delete nextSources[key];
          if (hasChoiceToDrop) {
            delete nextSources.modelChoice;
            delete nextValues.modelChoice;
          }

          set({
            setupByScope: {
              ...get().setupByScope,
              // Resetting one field breaks a pinned preset's "every field
              // matches" invariant, so the pin is released too.
              [scope]: {
                presetId: undefined,
                sources: nextSources,
                values: nextValues,
              },
            },
          });
        },

        resetAll: (scope, defaults) => {
          const current = getOrCreateSetup(get().setupByScope, scope, defaults);
          const { modelChoice: _modelChoice, ...values } = current.values;

          set({
            reasonsByScope: { ...get().reasonsByScope, [scope]: {} },
            setupByScope: {
              ...get().setupByScope,
              [scope]: {
                presetId: undefined,
                sources: {},
                values,
              },
            },
          });
        },

        clearPreset: (scope) => {
          const current = get().setupByScope[scope];
          if (!current?.presetId) {
            return;
          }

          set({
            setupByScope: {
              ...get().setupByScope,
              [scope]: { ...current, presetId: undefined },
            },
          });
        },
      };
    },
    {
      merge: (persisted, current) => ({
        ...current,
        setupByScope: normalizeSetupMap(
          (persisted as Partial<GenerationSetupState> | undefined)
            ?.setupByScope ?? current.setupByScope,
        ),
      }),
      // v1 copied `__new__` setups onto created threads without consuming
      // them, so persisted placeholders can hold a stale media lock. v2 → v3
      // backfills `brandingMode` for scopes that relied on enhance-off to
      // suppress branding (`backfillBrandingModeForDisabledEnhancement`).
      // v3 → v4 releases Studio's stored Auto (`releaseStudioAutoModel`).
      // v4 → v5 resets the avatar format (`resetUnchosenAvatarFormat`).
      migrate: (persisted, version) => {
        const setupByScope =
          (persisted as Partial<GenerationSetupState> | undefined)
            ?.setupByScope ?? {};
        const withoutStalePlaceholders = Object.fromEntries(
          Object.entries(setupByScope).filter(
            ([scope]) => !isNewAgentThreadScope(scope),
          ),
        );
        const migrated = releaseStudioAutoModel(
          backfillBrandingModeForDisabledEnhancement(withoutStalePlaceholders),
        );
        // A format stored from v5 on was chosen, so later upgrades keep it.
        return {
          setupByScope:
            version < 5 ? resetUnchosenAvatarFormat(migrated) : migrated,
        };
      },
      name: GENERATION_SETUP_STORAGE_KEY,
      partialize: (state) => ({
        setupByScope: withoutPerShotFields(state.setupByScope),
      }),
      version: GENERATION_SETUP_STORE_VERSION,
    },
  ),
);

/**
 * Reads a scope's setup, falling back to an agent-owned setup seeded from
 * `defaults` when the scope has never been written. Does not create the
 * scope entry — pure read.
 */
export function getGenerationSetup(
  scope: string,
  defaults: GenerationSetupValues,
): GenerationSetup {
  return getOrCreateSetup(
    useGenerationSetupStore.getState().setupByScope,
    scope,
    defaults,
  );
}

/** Runtime-only "why" reasons for the fields the agent currently owns. */
export function getGenerationSetupReasons(
  scope: string,
): Partial<Record<GenerationSetupFieldKey, string>> {
  return useGenerationSetupStore.getState().reasonsByScope[scope] ?? {};
}

export function setGenerationSetupField<K extends GenerationSetupFieldKey>(
  scope: string,
  key: K,
  value: GenerationSetupValues[K],
  defaults: GenerationSetupValues,
): void {
  useGenerationSetupStore.getState().setField(scope, key, value, defaults);
}

export function applyGenerationSetupRecommendation(
  scope: string,
  recommendation: GenerationSetupRecommendation,
  defaults: GenerationSetupValues,
): void {
  useGenerationSetupStore
    .getState()
    .applyRecommendation(scope, recommendation, defaults);
}

export function applyGenerationSetupPreset(
  scope: string,
  presetId: string,
  values: Partial<GenerationSetupValues>,
  defaults: GenerationSetupValues,
): void {
  useGenerationSetupStore
    .getState()
    .applyPreset(scope, presetId, values, defaults);
}

export function resetGenerationSetupField(
  scope: string,
  key: GenerationSetupFieldKey,
  defaults: GenerationSetupValues,
): void {
  useGenerationSetupStore.getState().resetField(scope, key, defaults);
}

export function resetGenerationSetupAll(
  scope: string,
  defaults: GenerationSetupValues,
): void {
  useGenerationSetupStore.getState().resetAll(scope, defaults);
}

export function clearGenerationSetupPreset(scope: string): void {
  useGenerationSetupStore.getState().clearPreset(scope);
}

/**
 * `/agent/new` writes its setup under the `__new__` scope for every
 * generation type. Once the URL catches up to the created thread, move those
 * setups onto the thread so the operator's in-flight picks survive. The
 * placeholder is consumed: a lock left behind would silently put every later
 * new conversation into direct media generation.
 */
export function adoptNewScopeSetup(fromScope: string, toScope: string): void {
  if (!fromScope || !toScope || fromScope === toScope) {
    return;
  }

  const setupByScope = useGenerationSetupStore.getState().setupByScope;
  const source = setupByScope[fromScope];
  if (!source) {
    return;
  }

  const { [fromScope]: _consumed, ...remaining } = setupByScope;
  useGenerationSetupStore.setState({
    setupByScope: setupByScope[toScope]
      ? remaining
      : { ...remaining, [toScope]: normalizeSetup(source) },
  });
}
