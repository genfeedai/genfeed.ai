import type { PromptTextareaSchema } from '@genfeedai/client/schemas';
import {
  IngredientCategory,
  IngredientFormat,
  ModelCategory,
  QualityTier,
} from '@genfeedai/contracts';
import type { MediaReference } from '@genfeedai/contracts/interfaces/components/media-reference.interface';
import type { UsePromptBarSyncOptions } from '@genfeedai/props/studio/prompt-bar.props';
import { act, renderHook } from '@testing-library/react';
import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePromptBarSync } from '@/hooks/prompt-bar/use-prompt-bar-sync/use-prompt-bar-sync';

type HostProps = Partial<UsePromptBarSyncOptions> & {
  initialReferences?: MediaReference[];
  initialSource?: 'brand' | 'ingredient' | '';
  isPickingReferences?: boolean;
};

/**
 * A prompt bar with a real form and real reference state, inside a page that
 * records what it was told.
 */
function renderPromptBar(initialProps: HostProps = {}) {
  const told = {
    configs: [] as Array<Partial<PromptTextareaSchema>>,
    datasets: [] as Array<Partial<PromptTextareaSchema>>,
    texts: [] as string[],
  };
  const view = renderHook(
    ({
      initialReferences = [],
      initialSource = '',
      isPickingReferences = false,
      ...options
    }: HostProps) => {
      const form = useForm<PromptTextareaSchema>({
        defaultValues: {
          format: IngredientFormat.PORTRAIT,
          height: 1920,
          models: ['model-1'],
          references: initialReferences.map(({ id }) => id),
          text: 'current text',
          width: 1080,
        },
      });
      const [references, setReferences] =
        useState<MediaReference[]>(initialReferences);
      const [referenceSource, setReferenceSource] = useState<
        'brand' | 'ingredient' | ''
      >(initialSource);
      const hasInitializedReferencesRef = useRef(false);
      const isUserSelectingReferencesRef = useRef(isPickingReferences);
      const [callbacks] = useState(() => ({
        onConfigChange: (config: Partial<PromptTextareaSchema>) => {
          told.configs.push(config);
        },
        onDatasetChange: (dataset: Partial<PromptTextareaSchema>) => {
          told.datasets.push(dataset);
        },
        onTextChange: (text: string) => {
          told.texts.push(text);
        },
      }));
      const sync = usePromptBarSync({
        ...callbacks,
        form,
        hasInitializedReferencesRef,
        isUserSelectingReferencesRef,
        referenceSource,
        references,
        setReferenceSource,
        setReferences,
        useSplitState: false,
        ...options,
      });
      return {
        form,
        // Read as the prompt bar does, so the form keeps it up to date.
        isValid: form.formState.isValid,
        referenceSource,
        references,
        sync,
      };
    },
    { initialProps },
  );
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  return {
    ...view,
    told,
    type: (text: string) =>
      act(() => {
        view.result.current.form.setValue('text', text);
        view.result.current.sync.handleTextareaChange();
      }),
    values: () => view.result.current.form.getValues(),
    wait,
  };
}

describe('usePromptBarSync', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('telling the page what changed', () => {
    it('sends typed text straight away when the page keeps text and settings apart', async () => {
      const bar = renderPromptBar({ useSplitState: true });

      bar.type('a red fox');
      expect(bar.told.texts).toEqual(['a red fox']);

      await bar.wait(1_000);
      expect(bar.told.configs).toEqual([]);
    });

    it('sends one whole prompt after a pause in typing otherwise', async () => {
      const bar = renderPromptBar();

      bar.type('a');
      await bar.wait(200);
      bar.type('a red');
      await bar.wait(200);
      bar.type('a red fox');
      await bar.wait(299);
      expect(bar.told.datasets).toEqual([]);

      await bar.wait(1);
      expect(bar.told.datasets).toMatchObject([
        { isValid: true, models: ['model-1'], text: 'a red fox' },
      ]);
    });

    it('sends settings to the settings callback when they are kept apart', async () => {
      const bar = renderPromptBar({ useSplitState: true });

      act(() => {
        bar.result.current.form.setValue('style', 'cinematic');
        bar.result.current.sync.triggerConfigChange();
      });
      await bar.wait(300);

      expect(bar.told.configs).toMatchObject([{ style: 'cinematic' }]);
      expect(bar.told.datasets).toEqual([]);
    });

    it.each([
      ['settings', true, 'configs'],
      ['whole prompt', false, 'datasets'],
    ] as const)(
      'flushes the pending %s at once, and only once',
      async (_what, useSplitState, target) => {
        const bar = renderPromptBar({ useSplitState });

        act(() => {
          bar.result.current.form.setValue('mood', 'calm');
          bar.result.current.sync.triggerConfigChange();
          bar.result.current.sync.flushConfigChange();
        });
        expect(bar.told[target]).toMatchObject([{ mood: 'calm' }]);

        await bar.wait(1_000);
        expect(bar.told[target]).toHaveLength(1);
      },
    );

    it('says nothing after the prompt bar is gone', async () => {
      const bar = renderPromptBar();
      bar.type('unsent');

      bar.unmount();
      await bar.wait(1_000);

      expect(bar.told.datasets).toEqual([]);
    });

    it("does not echo the page's own change back to it", async () => {
      const bar = renderPromptBar({ useSplitState: true });

      bar.rerender({ promptText: 'from the page', useSplitState: true });
      act(() => {
        bar.result.current.sync.isExternalUpdateRef.current = true;
        bar.result.current.sync.handleTextareaChange();
        bar.result.current.sync.triggerConfigChange();
      });
      await bar.wait(1_000);

      expect(bar.values().text).toBe('from the page');
      expect(bar.told).toEqual({ configs: [], datasets: [], texts: [] });
    });

    it('reports typing again once the change from the page has settled', async () => {
      const bar = renderPromptBar({ useSplitState: true });
      bar.rerender({ promptText: 'from the page', useSplitState: true });
      await bar.wait(0);

      bar.type('from the page, edited');

      expect(bar.told.texts).toEqual(['from the page, edited']);
    });
  });

  describe('taking values from the page', () => {
    it('takes a format only together with its size', () => {
      const bar = renderPromptBar({
        externalFormat: IngredientFormat.LANDSCAPE,
      });
      expect(bar.values().format).toBe(IngredientFormat.PORTRAIT);

      bar.rerender({
        externalFormat: IngredientFormat.LANDSCAPE,
        externalHeight: 1080,
        externalWidth: 1920,
      });
      expect(bar.values()).toMatchObject({
        format: IngredientFormat.LANDSCAPE,
        height: 1080,
        width: 1920,
      });
    });

    it('fills in a loaded prompt', () => {
      const bar = renderPromptBar({
        promptData: {
          blacklist: ['rain'],
          isValid: true,
          mood: 'happy',
          references: ['ref-1', 'ref-2'],
          style: 'cinematic',
          text: 'new prompt text',
        },
      });

      expect(bar.values()).toMatchObject({
        blacklist: ['rain'],
        mood: 'happy',
        references: ['ref-1', 'ref-2'],
        style: 'cinematic',
        text: 'new prompt text',
      });
    });

    it('does not put the same loaded prompt back over later typing', () => {
      const promptData = { isValid: true, text: 'loaded' };
      const bar = renderPromptBar({ promptData });

      bar.type('loaded, then edited');
      bar.rerender({ promptData });

      expect(bar.values().text).toBe('loaded, then edited');
    });

    it('takes the settings of a page that keeps them apart', () => {
      const bar = renderPromptBar({
        promptConfig: {
          autoSelectModel: true,
          duration: 5,
          format: IngredientFormat.SQUARE,
          isAudioEnabled: false,
          isBrandingEnabled: true,
          isValid: true,
          models: ['model-a', 'model-b'],
          quality: QualityTier.STANDARD,
          style: 'cinematic',
          tags: ['launch'],
        },
        useSplitState: true,
      });

      expect(bar.values()).toMatchObject({
        autoSelectModel: true,
        brandingMode: 'brand',
        duration: 5,
        format: IngredientFormat.SQUARE,
        isAudioEnabled: false,
        models: ['model-a', 'model-b'],
        quality: 'standard',
        style: 'cinematic',
        tags: ['launch'],
        text: 'current text',
      });
    });

    it('ignores separate settings on a page that does not keep them apart', () => {
      const bar = renderPromptBar({
        promptConfig: { format: IngredientFormat.SQUARE, isValid: true },
        promptText: 'ignored',
      });

      expect(bar.values()).toMatchObject({
        format: IngredientFormat.PORTRAIT,
        text: 'current text',
      });
    });

    it.each([
      ['a loaded prompt', 'promptData', false, 'auto', 'jpg'],
      ['separate settings', 'promptConfig', true, '21:9', 'png'],
    ] as const)(
      'keeps the exact model controls from %s without changing the size',
      (_from, prop, useSplitState, aspectRatio, outputFormat) => {
        const crunControls = {
          aspectRatio,
          contractVersion: 'reviewed-1',
          modelKey: 'crun/google/nano-banana-pro',
          outputFormat,
        };
        const bar = renderPromptBar({
          [prop]: { crunControls, isValid: true },
          useSplitState,
        });

        expect(bar.values()).toMatchObject({
          crunControls,
          height: 1920,
          width: 1080,
        });
      },
    );
  });

  describe('references from separate settings', () => {
    const config = (...references: string[]) => ({
      promptConfig: { isValid: true, references },
      useSplitState: true,
    });

    it('shows them, and clears them again', async () => {
      const bar = renderPromptBar({ useSplitState: true });

      bar.rerender(config('ref-1'));
      expect(bar.result.current.references).toEqual([{ id: 'ref-1' }]);
      expect(bar.result.current.referenceSource).toBe('ingredient');
      expect(bar.values().references).toEqual(['ref-1']);

      await bar.wait(0);
      bar.rerender(config());
      expect(bar.result.current.references).toEqual([]);
      expect(bar.result.current.referenceSource).toBe('');
      expect(bar.values().references).toEqual([]);
    });

    it.each([
      ['brand references are in use', { initialSource: 'brand' as const }],
      ['the person is choosing some', { isPickingReferences: true }],
    ])('leaves the current ones alone while %s', (_case, props) => {
      const bar = renderPromptBar({
        initialReferences: [{ id: 'mine' }],
        ...props,
        ...config('ref-1'),
      });

      expect(bar.result.current.references).toEqual([{ id: 'mine' }]);
      expect(bar.values().references).toEqual(['mine']);
    });
  });

  describe('changing what is generated', () => {
    it('starts again with no references and a portrait size', () => {
      const bar = renderPromptBar({
        externalFormat: IngredientFormat.LANDSCAPE,
        externalHeight: 1080,
        externalWidth: 1920,
        initialReferences: [{ id: 'ref-1' }],
        initialSource: 'ingredient',
      });

      bar.rerender({
        categoryType: IngredientCategory.VIDEO,
        externalFormat: IngredientFormat.LANDSCAPE,
        externalHeight: 1080,
        externalWidth: 1920,
      });

      expect(bar.result.current.references).toEqual([]);
      expect(bar.result.current.referenceSource).toBe('');
      expect(bar.values()).toMatchObject({
        format: IngredientFormat.PORTRAIT,
        height: 1920,
        references: [],
        width: 1080,
      });
    });

    it('drops selected models that cannot make it', () => {
      const models = [
        { category: ModelCategory.IMAGE, key: 'model-1' },
        { category: ModelCategory.VIDEO, key: 'model-2' },
      ] as UsePromptBarSyncOptions['models'];
      const bar = renderPromptBar({ models });
      act(() =>
        bar.result.current.form.setValue('models', ['model-1', 'model-2']),
      );

      bar.rerender({ categoryType: IngredientCategory.VIDEO, models });

      expect(bar.values().models).toEqual(['model-2']);
    });
  });
});
