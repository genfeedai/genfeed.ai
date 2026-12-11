import { Model } from '@genfeedai/client/models';
import { type ModelSchema, modelSchema } from '@genfeedai/client/schemas';
import { useCurrentUser } from '@genfeedai/contexts/user/user-context/user-context';
import { ModalEnum, ModelCategory, ModelProvider } from '@genfeedai/contracts';
import {
  MODEL_KEYS,
  MODEL_STRENGTHS,
  type ModelStrength,
} from '@genfeedai/contracts/constants';
import type {
  IModel,
  IModelProviderContracts,
} from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@genfeedai/hooks/auth/use-authed-service/use-authed-service';
import type { ModalModelProps } from '@genfeedai/props/modals/modal.props';
import { ModelsService } from '@genfeedai/services/ai/models.service';
import { useQuery } from '@tanstack/react-query';
import Modal from '@ui/modals/modal/Modal';
import { type ChangeEvent, useEffect, useMemo, useRef } from 'react';
import { useCrudModal } from '@/hooks/ui/use-crud-modal/use-crud-modal';
import ModalModelFormContent from './ModalModelFormContent';

export default function ModalModel({
  entity: model,
  onConfirm,
  onClose,
}: ModalModelProps) {
  const { currentUser } = useCurrentUser();
  const getModelsService = useAuthedService((token: string) =>
    ModelsService.getInstance(token),
  );
  const providerContractsQuery = useQuery<IModelProviderContracts>({
    enabled: Boolean(model?.id),
    queryFn: async ({ signal }) => {
      const service = await getModelsService();
      return service.getProviderContracts(model?.id ?? '', signal);
    },
    queryKey: ['model-provider-contracts', currentUser?.id ?? null, model?.id],
  });

  const modelCategories = useMemo(
    () => Object.values(ModelCategory) as ModelCategory[],
    [],
  );

  const modelProviders = useMemo(
    () => Object.values(ModelProvider) as ModelProvider[],
    [],
  );

  const modelKeys = useMemo(
    () => Object.values(MODEL_KEYS) as IModel['key'][],
    [],
  );

  const defaultModelValues = useMemo<ModelSchema>(
    () => ({
      category: modelCategories[0] ?? ModelCategory.IMAGE,
      cost: 0,
      description: '',
      key:
        modelKeys[0] ??
        (MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4_FAST as IModel['key']),
      label: '',
      provider: modelProviders[0] ?? ModelProvider.REPLICATE,
    }),
    [modelCategories, modelKeys, modelProviders],
  );

  // The list shown is the one read from the provider; sending it back would
  // freeze it as an operator edit, so it goes only once someone changes it.
  const hasEditedStrengths = useRef(false);

  const { form, formRef, isSubmitting, onSubmit, closeModal } = useCrudModal<
    IModel,
    ModelSchema
  >({
    defaultValues: defaultModelValues,
    entity: model || null,
    modalId: ModalEnum.MODEL,
    onClose,
    onConfirm,
    schema: modelSchema,
    serviceFactory: (token: string) => ModelsService.getInstance(token),
    transformSubmitData: ({ recommendedFor, ...formData }) =>
      new Model({
        ...formData,
        category: formData.category as ModelCategory,
        key: formData.key as IModel['key'],
        ...(hasEditedStrengths.current ? { recommendedFor } : {}),
      }),
  });

  // use-effect-audit: ignore writes the loaded values into the form store
  useEffect(() => {
    if (model) {
      form.reset({
        category: model.category || defaultModelValues.category,
        cost: model.cost ?? defaultModelValues.cost,
        description: model.description,
        key: (model.key || defaultModelValues.key) as IModel['key'],
        label: model.label,
        provider: model.provider || defaultModelValues.provider,
        recommendedFor: model.recommendedFor ?? [],
      });
      hasEditedStrengths.current = false;
    }
  }, [defaultModelValues, form, model]);

  const setFieldValue = <Field extends keyof ModelSchema>(
    field: Field,
    value: ModelSchema[Field],
  ) => {
    form.setValue(field as Parameters<typeof form.setValue>[0], value, {
      shouldValidate: true,
    });
  };

  const updateModalModel = (
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ) => {
    const { name, value } = event.target;

    switch (name) {
      case 'label':
        setFieldValue('label', value);
        break;

      case 'description':
        setFieldValue('description', value);
        break;

      case 'key':
        setFieldValue('key', value as IModel['key']);
        break;

      case 'category':
        setFieldValue('category', value as ModelCategory);
        break;

      case 'provider':
        setFieldValue('provider', value as ModelProvider);
        break;

      case 'cost': {
        const numericValue = value === '' ? 0 : Number(value);
        setFieldValue('cost', Number.isNaN(numericValue) ? 0 : numericValue);
        break;
      }

      default:
        break;
    }
  };

  const toggleStrength = (strength: ModelStrength, isSelected: boolean) => {
    const current = form.getValues('recommendedFor') ?? [];
    hasEditedStrengths.current = true;
    setFieldValue(
      'recommendedFor',
      MODEL_STRENGTHS.filter((candidate) =>
        candidate === strength ? isSelected : current.includes(candidate),
      ),
    );
  };

  const cancelModalModel = () => closeModal(false);

  return (
    <Modal id={ModalEnum.MODEL} title={model ? 'Edit Model' : 'Add Model'}>
      <ModalModelFormContent
        form={form}
        formRef={formRef}
        onSubmit={onSubmit}
        isSubmitting={isSubmitting}
        updateModalModel={updateModalModel}
        cancelModalModel={cancelModalModel}
        onStrengthToggle={toggleStrength}
        model={model}
        modelProviders={modelProviders}
        modelCategories={modelCategories}
        providerContracts={providerContractsQuery.data}
        isProviderContractsError={providerContractsQuery.isError}
        isProviderContractsLoading={providerContractsQuery.isLoading}
      />
    </Modal>
  );
}
