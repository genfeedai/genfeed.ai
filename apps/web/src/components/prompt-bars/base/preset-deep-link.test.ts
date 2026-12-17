import type { PromptTextareaSchema } from '@genfeedai/client/schemas';
import { ModelCategory } from '@genfeedai/contracts';
import type { IPreset } from '@genfeedai/contracts/interfaces';
import type { UseFormReturn } from 'react-hook-form';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyPresetSelection,
  clearPresetSelection,
  consumePresetDeepLink,
  parsePresetQueryParam,
} from './preset-deep-link';

function makePreset(overrides: Partial<IPreset> = {}): IPreset {
  return {
    category: ModelCategory.VIDEO,
    createdAt: '2026-01-01T00:00:00.000Z',
    description: 'A short meme clip.',
    id: 'preset-row-1',
    isActive: true,
    isDeleted: false,
    key: 'studio-meme',
    label: 'Meme',
    organizationId: null,
    prompt: 'Create a short reaction meme about your topic.',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function createHarness() {
  const values: Partial<Record<keyof PromptTextareaSchema, unknown>> = {};
  const warnings: string[] = [];
  let selectedPreset = '';
  let lastTextChange = '';
  let lastTextValue = '';
  let selectedModel = '';
  let expanded = false;
  let configChanges = 0;

  const form = {
    setValue: (field: keyof PromptTextareaSchema, value: unknown) => {
      values[field] = value;
    },
  } as unknown as UseFormReturn<PromptTextareaSchema>;

  return {
    form,
    get state() {
      return {
        configChanges,
        expanded,
        lastTextChange,
        lastTextValue,
        selectedModel,
        selectedPreset,
        values,
        warnings,
      };
    },
    notifyWarning: (message: string) => {
      warnings.push(message);
    },
    onExpand: () => {
      expanded = true;
    },
    onModelSelect: (model: string) => {
      selectedModel = model;
    },
    onTextChange: (text: string) => {
      lastTextChange = text;
    },
    setSelectedPreset: (key: string) => {
      selectedPreset = key;
    },
    setTextValue: (text: string) => {
      lastTextValue = text;
    },
    triggerConfigChange: () => {
      configChanges += 1;
    },
  };
}

describe('parsePresetQueryParam', () => {
  it('returns trimmed valid preset keys', () => {
    expect(
      parsePresetQueryParam(new URLSearchParams('preset=studio-meme')),
    ).toBe('studio-meme');
    expect(
      parsePresetQueryParam(new URLSearchParams('preset=%20ad-ugc-selfie%20')),
    ).toBe('ad-ugc-selfie');
  });

  it('rejects absent, empty, or unsafe preset keys', () => {
    expect(parsePresetQueryParam(new URLSearchParams())).toBeNull();
    expect(parsePresetQueryParam(new URLSearchParams('preset='))).toBeNull();
    expect(
      parsePresetQueryParam(new URLSearchParams('preset=../etc/passwd')),
    ).toBeNull();
    expect(
      parsePresetQueryParam(new URLSearchParams('preset=<script>')),
    ).toBeNull();
  });
});

describe('applyPresetSelection and clearPresetSelection', () => {
  it('writes prompt, prompt_template attribution, model, elements, duration, and blacklist', () => {
    const harness = createHarness();
    const preset = makePreset({
      blacklists: ['watermark', 'text'],
      camera: 'handheld',
      cameraMovement: 'pan',
      duration: 5,
      lens: '35mm',
      lighting: 'natural',
      model: 'fal/kling-2',
      mood: 'energetic',
      scene: 'office',
      style: 'ugc',
    });

    const injected = applyPresetSelection({
      form: harness.form,
      onModelSelect: harness.onModelSelect,
      onTextChange: harness.onTextChange,
      preset,
      setSelectedPreset: harness.setSelectedPreset,
      triggerConfigChange: harness.triggerConfigChange,
    });

    expect(injected).toBe('Create a short reaction meme about your topic.');
    expect(harness.state.selectedPreset).toBe('studio-meme');
    expect(harness.state.selectedModel).toBe('fal/kling-2');
    expect(harness.state.lastTextChange).toBe(
      'Create a short reaction meme about your topic.',
    );
    expect(harness.state.configChanges).toBe(1);
    expect(harness.state.values).toEqual({
      blacklist: ['watermark', 'text'],
      camera: 'handheld',
      cameraMovement: 'pan',
      duration: 5,
      lens: '35mm',
      lighting: 'natural',
      mood: 'energetic',
      prompt_template: 'studio-meme',
      scene: 'office',
      style: 'ugc',
      text: 'Create a short reaction meme about your topic.',
    });
  });

  it('clears selected preset and prompt_template attribution', () => {
    const harness = createHarness();
    applyPresetSelection({
      form: harness.form,
      preset: makePreset(),
      setSelectedPreset: harness.setSelectedPreset,
    });

    clearPresetSelection(harness.form, harness.setSelectedPreset);

    expect(harness.state.selectedPreset).toBe('');
    expect(harness.state.values.prompt_template).toBeUndefined();
  });
});

describe('consumePresetDeepLink', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('prefers an organization override over a platform default and strips preset from the URL', () => {
    window.history.replaceState(
      null,
      '',
      '/acme/brand/playground?preset=studio-meme&utm_source=presets',
    );
    const harness = createHarness();
    const consumedRef = { current: null as string | null };
    const platform = makePreset({
      id: 'platform-1',
      organizationId: null,
      prompt: 'Platform default prompt',
    });
    const orgOverride = makePreset({
      id: 'org-1',
      model: 'fal/kling-2',
      organizationId: 'org-123',
      prompt: 'Org custom meme prompt',
    });

    const outcome = consumePresetDeepLink({
      consumedRef,
      form: harness.form,
      notifyWarning: harness.notifyWarning,
      onExpand: harness.onExpand,
      onTextChange: harness.onTextChange,
      presetQueryKey: 'studio-meme',
      presets: [platform, orgOverride],
      setSelectedPreset: harness.setSelectedPreset,
      setTextValue: harness.setTextValue,
      triggerConfigChange: harness.triggerConfigChange,
    });

    expect(outcome).toBe('applied');
    expect(harness.state.selectedPreset).toBe('studio-meme');
    expect(harness.state.values.prompt_template).toBe('studio-meme');
    expect(harness.state.values.text).toBe('Org custom meme prompt');
    expect(harness.state.values.models).toEqual(['fal/kling-2']);
    expect(harness.state.lastTextValue).toBe('Org custom meme prompt');
    expect(harness.state.expanded).toBe(true);
    expect(harness.state.warnings).toEqual([]);
    expect(window.location.search).toBe('?utm_source=presets');
  });

  it('ignores inactive or deleted presets and reports not-found', () => {
    window.history.replaceState(
      null,
      '',
      '/acme/brand/playground?preset=studio-meme',
    );
    const harness = createHarness();
    const consumedRef = { current: null as string | null };

    const outcome = consumePresetDeepLink({
      consumedRef,
      form: harness.form,
      notifyWarning: harness.notifyWarning,
      onExpand: harness.onExpand,
      presetQueryKey: 'studio-meme',
      presets: [
        makePreset({ isDeleted: true }),
        makePreset({ id: 'inactive', isActive: false }),
      ],
      setSelectedPreset: harness.setSelectedPreset,
      setTextValue: harness.setTextValue,
    });

    expect(outcome).toBe('not-found');
    expect(harness.state.selectedPreset).toBe('');
    expect(harness.state.values.prompt_template).toBeUndefined();
    expect(harness.state.warnings).toEqual([
      'Preset "studio-meme" was not found.',
    ]);
    expect(window.location.search).toBe('');
  });

  it('skips until presets load and does not re-consume the same key twice', () => {
    const harness = createHarness();
    const consumedRef = { current: null as string | null };

    expect(
      consumePresetDeepLink({
        consumedRef,
        form: harness.form,
        notifyWarning: harness.notifyWarning,
        onExpand: harness.onExpand,
        presetQueryKey: 'studio-meme',
        presets: [],
        setSelectedPreset: harness.setSelectedPreset,
        setTextValue: harness.setTextValue,
      }),
    ).toBe('skipped');

    expect(
      consumePresetDeepLink({
        consumedRef,
        form: harness.form,
        notifyWarning: harness.notifyWarning,
        onExpand: harness.onExpand,
        presetQueryKey: 'studio-meme',
        presets: [makePreset()],
        setSelectedPreset: harness.setSelectedPreset,
        setTextValue: harness.setTextValue,
      }),
    ).toBe('applied');

    expect(
      consumePresetDeepLink({
        consumedRef,
        form: harness.form,
        notifyWarning: harness.notifyWarning,
        onExpand: harness.onExpand,
        presetQueryKey: 'studio-meme',
        presets: [makePreset()],
        setSelectedPreset: harness.setSelectedPreset,
        setTextValue: harness.setTextValue,
      }),
    ).toBe('skipped');
  });
});
