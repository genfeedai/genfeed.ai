import type { PromptTextareaSchema } from '@genfeedai/client/schemas';
import {
  IngredientFormat,
  ModelCategory,
  ModelLifecycle,
  ModelProvider,
  QualityTier,
  RouterPriority,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { IModel } from '@genfeedai/contracts/interfaces';
import type { PromptBarModelControlsProps } from '@genfeedai/props/studio/prompt-bar.props';
import type { ModelChoicePickerProps } from '@genfeedai/props/ui/model-selector/model-selector.props';
import { act, render } from '@testing-library/react';
import { createRef } from 'react';
import type { UseFormReturn } from 'react-hook-form';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PromptBarModelControls from '@/components/prompt-bars/components/model-controls/PromptBarModelControls';

vi.mock('@genfeedai/helpers/aspect-ratio.helper', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@genfeedai/helpers/aspect-ratio.helper')
    >();

  return {
    ...actual,
    isAspectRatioSupported: () => true,
  };
});

vi.mock('@ui/dropdowns/model-selector/useModelFavorites', () => ({
  useModelFavorites: () => ({
    favoriteModelKeys: [],
    onFavoriteToggle: vi.fn(),
  }),
}));

const picker: { props?: ModelChoicePickerProps } = {};

vi.mock('@ui/dropdowns/model-selector/ModelChoicePicker', () => ({
  default: (props: ModelChoicePickerProps) => {
    picker.props = props;
    return null;
  },
}));

describe('PromptBarModelControls', () => {
  const mockSetValue = vi.fn();
  const formValues: Record<string, unknown> = {};

  beforeEach(() => {
    mockSetValue.mockClear();
    mockSetValue.mockImplementation((name: string, value: unknown) => {
      formValues[name] = value;
    });
    for (const key of Object.keys(formValues)) {
      delete formValues[key];
    }
    picker.props = undefined;
  });

  const mockForm: UseFormReturn<PromptTextareaSchema> = {
    getValues: vi.fn((field?: string) => {
      if (field === 'format') {
        return IngredientFormat.PORTRAIT;
      }
      if (field === 'prioritize') {
        return RouterPriority.BALANCED;
      }
      return undefined;
    }),
    setValue: mockSetValue,
    watch: vi.fn((field?: string) => {
      if (field === 'autoSelectModel') {
        return false;
      }
      if (field === 'prioritize') {
        return RouterPriority.BALANCED;
      }
      return undefined;
    }),
  } as unknown as UseFormReturn<PromptTextareaSchema>;

  const model: IModel = {
    category: ModelCategory.IMAGE,
    cost: 1,
    createdAt: '2024-01-01',
    id: 'model-1',
    isActive: true,
    isDefault: true,
    isDeleted: false,
    key: MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_3,
    label: 'Imagen 3',
    lifecycle: ModelLifecycle.AVAILABLE,
    provider: ModelProvider.REPLICATE,
    updatedAt: '2024-01-01',
  };

  const baseProps: PromptBarModelControlsProps = {
    controlClass: 'control-class',
    currentModelCategory: ModelCategory.IMAGE,
    form: mockForm,
    getDefaultVideoResolution: vi.fn().mockReturnValue(undefined),
    getModelDefaultDuration: vi.fn().mockReturnValue(undefined),
    hasModelButton: true,
    isAdvancedMode: true,
    isModelNotSet: false,
    modelDropdownRef: createRef<HTMLButtonElement>(),
    models: [model],
    normalizedWatchedModels: [model.key],
    promptBarHeight: 0,
    selectedModels: [model],
    triggerConfigChange: vi.fn(),
    watchedFormat: IngredientFormat.PORTRAIT,
    watchedModels: [model.key],
  };

  const draftModel: IModel = {
    ...model,
    category: ModelCategory.VIDEO,
    cost: 35,
    id: 'draft-video',
    isDefault: false,
    key: 'sample/draft-video',
    label: 'Draft video',
    lifecycle: ModelLifecycle.RECOMMENDED,
    qualityTier: QualityTier.BASIC,
  };
  const hdModel: IModel = {
    ...draftModel,
    cost: 217,
    id: 'hd-video',
    key: 'sample/hd-video',
    label: 'HD video',
    qualityTier: QualityTier.HIGH,
  };
  const videoProps: PromptBarModelControlsProps = {
    ...baseProps,
    currentModelCategory: ModelCategory.VIDEO,
    models: [draftModel, hdModel],
    normalizedWatchedModels: [],
    selectedModels: [],
    watchedModels: [],
  };

  it('offers the models that fit the format', () => {
    render(<PromptBarModelControls {...baseProps} />);

    expect(picker.props?.models).toEqual([model]);
    expect(picker.props?.selection).toEqual({
      choiceId: '',
      modelKey: model.key,
    });
  });

  it('hands the model choice back to Genfeed on Auto', () => {
    render(<PromptBarModelControls {...baseProps} />);

    act(() => picker.props?.onChange({ choiceId: '', modelKey: '' }));

    expect(formValues).toMatchObject({
      autoSelectModel: true,
      models: [],
      prioritize: RouterPriority.BALANCED,
    });
  });

  it('runs an exact model when one is picked', () => {
    render(<PromptBarModelControls {...baseProps} />);

    act(() => picker.props?.onChange({ choiceId: '', modelKey: model.key }));

    expect(formValues).toMatchObject({
      autoSelectModel: false,
      models: [model.key],
    });
  });

  it('runs the model behind a picked result and keeps showing the result', () => {
    const { rerender } = render(<PromptBarModelControls {...videoProps} />);

    act(() => picker.props?.onChange({ choiceId: 'hd', modelKey: '' }));

    expect(formValues).toMatchObject({
      autoSelectModel: false,
      models: [hdModel.key],
    });

    rerender(
      <PromptBarModelControls {...videoProps} watchedModels={[hdModel.key]} />,
    );
    expect(picker.props?.selection).toEqual({ choiceId: 'hd', modelKey: '' });
  });

  it('stops naming the result once another model is set on the form', () => {
    const { rerender } = render(<PromptBarModelControls {...videoProps} />);
    act(() => picker.props?.onChange({ choiceId: 'hd', modelKey: '' }));

    rerender(
      <PromptBarModelControls
        {...videoProps}
        watchedModels={[draftModel.key]}
      />,
    );

    expect(picker.props?.selection).toEqual({
      choiceId: '',
      modelKey: draftModel.key,
    });
  });
});
