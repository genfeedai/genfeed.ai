import { RouterPriority } from '@genfeedai/contracts';
import { renderHook } from '@testing-library/react';
import { AUTO_MODEL_OPTION_VALUE } from '@ui/dropdowns/model-selector/model-selector.constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type UseStudioModelFallbacksParams,
  useStudioModelFallbacks,
} from '@/features/studio/playground/hooks/useStudioModelFallbacks';
import { getDefaultStudioPlaygroundSettings } from '@/features/studio/playground/utils/studio-playground-settings';
import { getStudioPlaygroundTypeConfig } from '@/features/studio/playground/utils/studio-playground-types';

const mocks = vi.hoisted(() => ({
  advancedMode: { isAdvancedMode: false, isLoaded: true },
}));

vi.mock(
  '@/features/studio/hooks/use-advanced-mode-preference/use-advanced-mode-preference',
  () => ({ useAdvancedModePreference: () => mocks.advancedMode }),
);

function render(settings: Partial<UseStudioModelFallbacksParams['settings']>) {
  const updateSettings = vi.fn();
  renderHook(() =>
    useStudioModelFallbacks({
      capabilities: getStudioPlaygroundTypeConfig('image').capabilities,
      handoffPayload: null,
      isModelCatalogReady: true,
      models: [],
      notificationsService: {
        info: vi.fn(),
      } as unknown as UseStudioModelFallbacksParams['notificationsService'],
      savedModel: undefined,
      settings: {
        ...getDefaultStudioPlaygroundSettings('image'),
        modelKey: AUTO_MODEL_OPTION_VALUE,
        prioritize: RouterPriority.QUALITY,
        ...settings,
      },
      type: 'image',
      updateSettings,
    }),
  );
  return updateSettings;
}

describe('useStudioModelFallbacks brand layer', () => {
  beforeEach(() => {
    mocks.advancedMode = { isAdvancedMode: false, isLoaded: true };
  });

  it.each([{ brandLayerHeadline: 'Back to work' }, { brandLayerLogo: true }])(
    'turns %o off in Auto, where its control is hidden',
    (layer) => {
      expect(render(layer)).toHaveBeenCalledExactlyOnceWith({
        brandLayerHeadline: '',
        brandLayerLogo: false,
      });
    },
  );

  it('keeps the layer in Advanced and until the mode is known', () => {
    mocks.advancedMode = { isAdvancedMode: true, isLoaded: true };
    expect(render({ brandLayerLogo: true })).not.toHaveBeenCalled();

    mocks.advancedMode = { isAdvancedMode: false, isLoaded: false };
    expect(render({ brandLayerLogo: true })).not.toHaveBeenCalled();
  });

  it('writes nothing in Auto when no layer is set', () => {
    expect(
      render({ brandLayerHeadline: '', brandLayerLogo: false }),
    ).not.toHaveBeenCalled();
  });
});
