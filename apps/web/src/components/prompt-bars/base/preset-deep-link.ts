import type { PromptTextareaSchema } from '@genfeedai/client/schemas';
import type { IPreset } from '@genfeedai/contracts/interfaces';
import type { UseFormReturn } from 'react-hook-form';

const PRESET_QUERY_PARAM = 'preset';

const PRESET_KEY_PATTERN = /^[a-z0-9][a-z0-9_-]{0,127}$/i;

type PresetWithLegacyBlacklist = IPreset & {
  blacklist?: Array<string | undefined>;
};

interface ApplyPresetSelectionParams {
  form: UseFormReturn<PromptTextareaSchema>;
  onModelSelect?: (modelKey: string) => void;
  onTextChange?: (text: string) => void;
  preset: IPreset;
  setSelectedPreset: (key: string) => void;
  triggerConfigChange?: () => void;
}

interface ConsumePresetDeepLinkParams {
  consumedRef: { current: string | null };
  form: UseFormReturn<PromptTextareaSchema>;
  notifyWarning: (message: string) => void;
  onExpand: () => void;
  onTextChange?: (text: string) => void;
  presetQueryKey: string | null;
  presets: readonly IPreset[];
  setSelectedPreset: (key: string) => void;
  setTextValue: (text: string) => void;
  triggerConfigChange?: () => void;
}

/** Extracts a valid `?preset=<key>` deep-link parameter, or null when absent/invalid. */
export function parsePresetQueryParam(
  searchParams: Pick<URLSearchParams, 'get'> | null | undefined,
): string | null {
  const raw = searchParams?.get(PRESET_QUERY_PARAM)?.trim() ?? '';
  return raw && PRESET_KEY_PATTERN.test(raw) ? raw : null;
}

/**
 * Resolves a preset key against the organization's usable preset list.
 * Organization-owned overrides win over platform defaults (`organizationId == null`),
 * and deleted or inactive presets are never applied.
 */
function findPresetByKey(
  presets: readonly IPreset[],
  key: string,
): IPreset | undefined {
  let platformMatch: IPreset | undefined;
  for (const preset of presets) {
    if (preset.key !== key || preset.isDeleted || preset.isActive === false) {
      continue;
    }
    if (preset.organizationId) {
      return preset;
    }
    platformMatch ??= preset;
  }
  return platformMatch;
}

/**
 * Applies a preset to the prompt bar form and stamps `prompt_template` with
 * the preset key so downstream generation payloads preserve preset attribution.
 */
export function applyPresetSelection({
  form,
  onModelSelect,
  onTextChange,
  preset,
  setSelectedPreset,
  triggerConfigChange,
}: ApplyPresetSelectionParams): string {
  setSelectedPreset(preset.key);

  const textToInject = preset.prompt || preset.description;
  form.setValue('text', textToInject, { shouldValidate: true });
  form.setValue('prompt_template', preset.key, { shouldValidate: true });

  onTextChange?.(textToInject);

  if (preset.model && onModelSelect) {
    onModelSelect(preset.model);
  }

  if (preset.style) {
    form.setValue('style', preset.style, { shouldValidate: true });
  }

  if (preset.camera) {
    form.setValue('camera', preset.camera, { shouldValidate: true });
  }

  if (preset.cameraMovement) {
    form.setValue('cameraMovement', preset.cameraMovement, {
      shouldValidate: true,
    });
  }

  if (preset.scene) {
    form.setValue('scene', preset.scene, { shouldValidate: true });
  }

  if (preset.mood) {
    form.setValue('mood', preset.mood, { shouldValidate: true });
  }

  if (preset.lighting) {
    form.setValue('lighting', preset.lighting, { shouldValidate: true });
  }

  if (preset.lens) {
    form.setValue('lens', preset.lens, { shouldValidate: true });
  }

  if (
    typeof preset.duration === 'number' &&
    Number.isFinite(preset.duration) &&
    preset.duration > 0
  ) {
    form.setValue('duration', preset.duration, { shouldValidate: true });
  }

  const presetBlacklist =
    preset.blacklists || (preset as PresetWithLegacyBlacklist).blacklist;
  if (presetBlacklist?.length) {
    const blacklist = [...presetBlacklist].filter(
      (key): key is string => key !== undefined,
    );
    form.setValue('blacklist', blacklist, { shouldValidate: true });
  }

  triggerConfigChange?.();

  return textToInject;
}

export function clearPresetSelection(
  form: UseFormReturn<PromptTextareaSchema>,
  setSelectedPreset: (key: string) => void,
): void {
  setSelectedPreset('');
  form.setValue('prompt_template', undefined, { shouldValidate: true });
}

/** Removes `?preset=` from the URL after consumption so reloads do not re-apply it. */
function clearPresetQueryParam(): void {
  if (typeof window === 'undefined') {
    return;
  }
  const url = new URL(window.location.href);
  if (!url.searchParams.has(PRESET_QUERY_PARAM)) {
    return;
  }
  url.searchParams.delete(PRESET_QUERY_PARAM);
  window.history.replaceState(null, '', url);
}

/**
 * Consumes `?preset=<key>` once the organization's usable presets have loaded.
 * Applies a matching preset (recording `prompt_template` attribution) or warns
 * when no active preset matches, then strips the query param from the URL.
 */
export function consumePresetDeepLink({
  consumedRef,
  form,
  notifyWarning,
  onExpand,
  onTextChange,
  presetQueryKey,
  presets,
  setSelectedPreset,
  setTextValue,
  triggerConfigChange,
}: ConsumePresetDeepLinkParams): 'applied' | 'not-found' | 'skipped' {
  if (
    !presetQueryKey ||
    presets.length === 0 ||
    consumedRef.current === presetQueryKey
  ) {
    return 'skipped';
  }
  consumedRef.current = presetQueryKey;

  const matchedPreset = findPresetByKey(presets, presetQueryKey);
  if (matchedPreset) {
    const textToInject = applyPresetSelection({
      form,
      onModelSelect: (modelKey) => {
        form.setValue('models', [modelKey], { shouldValidate: true });
      },
      onTextChange,
      preset: matchedPreset,
      setSelectedPreset,
      triggerConfigChange,
    });
    setTextValue(textToInject.trim());
    onExpand();
    clearPresetQueryParam();
    return 'applied';
  }

  clearPresetSelection(form, setSelectedPreset);
  notifyWarning(`Preset "${presetQueryKey}" was not found.`);
  clearPresetQueryParam();
  return 'not-found';
}
