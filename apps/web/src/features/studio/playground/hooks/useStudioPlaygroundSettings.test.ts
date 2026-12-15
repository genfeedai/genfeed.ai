import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { act, renderHook, waitFor } from '@testing-library/react';
import {
  buildStudioGenerationSetupScope,
  useGenerationSetupStore,
} from '@ui/dropdowns/generation-setup/generation-setup.store';
import { AUTO_MODEL_OPTION_VALUE } from '@ui/dropdowns/model-selector/model-selector.constants';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  getDefaultStudioPlaygroundState,
  STUDIO_PLAYGROUND_STORAGE_KEY,
} from '@/features/studio/playground/utils/studio-playground-storage';
import { useStudioPlaygroundSettings } from './useStudioPlaygroundSettings';

describe('useStudioPlaygroundSettings', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useGenerationSetupStore.setState({ reasonsByScope: {}, setupByScope: {} });
  });

  it('reports hydration only after the persisted type is restored', async () => {
    window.localStorage.setItem(
      STUDIO_PLAYGROUND_STORAGE_KEY,
      JSON.stringify({
        settingsByType: {},
        type: 'video',
      }),
    );

    const { result } = renderHook(() => useStudioPlaygroundSettings());

    await waitFor(() => expect(result.current.isHydrated).toBe(true));
    expect(result.current.type).toBe('video');
  });

  it('atomically switches type and writes remix settings into that type bucket', async () => {
    const { result } = renderHook(() => useStudioPlaygroundSettings());
    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    act(() => {
      result.current.applyTypeSettings('video', {
        aspectRatio: '9:16',
        duration: 8,
        outputs: 3,
      });
    });

    expect(result.current.type).toBe('video');
    expect(result.current.settings).toMatchObject({
      aspectRatio: '9:16',
      duration: 8,
      outputs: 3,
    });
  });
  it('atomically restores music and clears stale fields while Output is unmounted', async () => {
    const { result } = renderHook(() => useStudioPlaygroundSettings());
    await waitFor(() => expect(result.current.isHydrated).toBe(true));
    act(() =>
      result.current.applyTypeSettings('music', {
        modelKey: MODEL_KEYS.FAL_ELEVENLABS_MUSIC,
        duration: 90,
        lyrics: 'legacy verse',
        instrumental: false,
      }),
    );
    expect(result.current.settings.lyrics).toBe('legacy verse');
    act(() =>
      result.current.updateSettings({
        modelKey: MODEL_KEYS.REPLICATE_META_MUSICGEN,
      }),
    );
    expect(result.current.settings).toMatchObject({
      duration: 30,
      instrumental: true,
      lyrics: undefined,
    });
    act(() =>
      result.current.applyTypeSettings('music', {
        lyrics: 'restored verse',
        instrumental: false,
        modelKey: MODEL_KEYS.FAL_ELEVENLABS_MUSIC,
        duration: 90,
      }),
    );
    expect(result.current.settings).toMatchObject({
      duration: 90,
      instrumental: false,
      lyrics: 'restored verse',
    });
    act(() =>
      result.current.updateSettings({
        modelKey: 'auto',
        duration: undefined,
        lyrics: undefined,
        instrumental: undefined,
      }),
    );
    expect(result.current.settings).toMatchObject({
      duration: undefined,
      instrumental: undefined,
      lyrics: undefined,
    });
  });

  it('restores a saved draft for every type and reports all types back', async () => {
    const { result } = renderHook(() => useStudioPlaygroundSettings());
    await waitFor(() => expect(result.current.isHydrated).toBe(true));
    const saved = getDefaultStudioPlaygroundState();

    act(() =>
      result.current.restoreSettings({
        settingsByType: {
          ...saved.settingsByType,
          image: {
            ...saved.settingsByType.image,
            aspectRatio: '16:9',
            blacklist: ['blurry'],
          },
          video: { ...saved.settingsByType.video, aspectRatio: '9:16' },
        },
        type: 'video',
      }),
    );

    expect(result.current.type).toBe('video');
    expect(result.current.settings.aspectRatio).toBe('9:16');
    expect(result.current.settingsByType.image).toMatchObject({
      aspectRatio: '16:9',
      blacklist: ['blurry'],
    });
    // Unchanged fields stay default-owned so recommendations still apply.
    const imageSetup =
      useGenerationSetupStore.getState().setupByScope[
        buildStudioGenerationSetupScope('image')
      ];
    expect(imageSetup?.sources.aspectRatio).toBe('user');
    expect(imageSetup?.sources.outputs).toBeUndefined();
  });

  it('clears optional settings the restored draft left empty', async () => {
    const { result } = renderHook(() => useStudioPlaygroundSettings());
    await waitFor(() => expect(result.current.isHydrated).toBe(true));
    act(() =>
      result.current.updateSettings({
        folder: 'folder-1',
        style: 'noir',
        voiceId: 'voice-1',
      }),
    );
    expect(result.current.settings).toMatchObject({
      folder: 'folder-1',
      style: 'noir',
    });

    // A sanitized draft with no style, folder or voice.
    act(() =>
      result.current.restoreSettings(getDefaultStudioPlaygroundState()),
    );

    expect(result.current.settings.style).toBeUndefined();
    expect(result.current.settings.folder).toBeUndefined();
    expect(result.current.settings.voiceId).toBeUndefined();
  });

  it.each(['image', 'music'] as const)(
    'treats its own return to Auto as no pick for %s',
    async (type) => {
      const { result } = renderHook(() => useStudioPlaygroundSettings());
      await waitFor(() => expect(result.current.isHydrated).toBe(true));
      act(() => result.current.setType(type));
      act(() =>
        result.current.updateSettings({
          modelKey: MODEL_KEYS.FAL_ELEVENLABS_MUSIC,
        }),
      );
      expect(result.current.sources.modelKey).toBe('user');

      act(() =>
        result.current.updateSettings({ modelKey: AUTO_MODEL_OPTION_VALUE }),
      );

      expect(result.current.settings.modelKey).toBe(AUTO_MODEL_OPTION_VALUE);
      expect(result.current.sources.modelKey).toBeUndefined();
    },
  );
});
