import type { ModelSchema } from '@genfeedai/client/schemas';
import {
  ButtonSize,
  ButtonVariant,
  type ModelCategory,
  ModelCategory as ModelCategoryValue,
  type ModelProvider,
} from '@genfeedai/contracts';
import type { ModelStrength } from '@genfeedai/contracts/constants';
import type {
  IModel,
  IModelProviderContracts,
} from '@genfeedai/contracts/interfaces';
import {
  hasFormErrors,
  parseFormErrors,
} from '@genfeedai/helpers/ui/form-error/form-error.helper';
import {
  getModelCategoryBadgeColors,
  getModelProviderBadgeColors,
  getModelProviderLabel,
} from '@genfeedai/helpers/ui/model-badge.helper';
import ModalActions from '@ui/modals/actions/ModalActions';
import { Alert } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import FormControl from '@ui/primitives/field';
import { Form, FormRow } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { useTranslations } from 'next-intl';
import type { ChangeEvent, FormEvent, RefObject } from 'react';
import type { UseFormReturn } from 'react-hook-form';
import ModelProviderContractDetails from './ModelProviderContractDetails';
import ModelStrengthsField from './ModelStrengthsField';

/** Only models that make pictures or footage have strengths to route on. */
const STRENGTH_CATEGORIES: readonly string[] = [
  ModelCategoryValue.IMAGE,
  ModelCategoryValue.IMAGE_EDIT,
  ModelCategoryValue.VIDEO,
  ModelCategoryValue.VIDEO_EDIT,
];

type ModalModelFormContentProps = {
  form: UseFormReturn<ModelSchema>;
  formRef: RefObject<HTMLFormElement | null>;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  isSubmitting: boolean;
  updateModalModel: (
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ) => void;
  cancelModalModel: () => void;
  onStrengthToggle: (strength: ModelStrength, isSelected: boolean) => void;
  model: IModel | undefined | null;
  modelProviders: ModelProvider[];
  modelCategories: ModelCategory[];
  providerContracts?: IModelProviderContracts;
  isProviderContractsError: boolean;
  isProviderContractsLoading: boolean;
};

export default function ModalModelFormContent({
  form,
  formRef,
  onSubmit,
  isSubmitting,
  updateModalModel,
  cancelModalModel,
  onStrengthToggle,
  model,
  modelProviders,
  modelCategories,
  providerContracts,
  isProviderContractsError,
  isProviderContractsLoading,
}: ModalModelFormContentProps) {
  const selectedProvider = form.watch('provider');
  const selectedCategory = form.watch('category');
  const selectedStrengths = form.watch('recommendedFor') ?? [];
  const translate = useTranslations('ui.modelForm');

  return (
    <Form ref={formRef} onSubmit={onSubmit}>
      {hasFormErrors(form.formState.errors) && (
        <Alert variant="destructive">
          <div className="space-y-1">
            {parseFormErrors(form.formState.errors).map((error) => (
              <div key={error}>{error}</div>
            ))}
          </div>
        </Alert>
      )}
      <FormControl label={translate('label.label')}>
        <Input
          type="text"
          name="label"
          control={form.control}
          onChange={updateModalModel}
          placeholder={translate('label.placeholder')}
          isRequired={true}
          isDisabled={isSubmitting}
        />
      </FormControl>
      <FormControl label={translate('description.label')}>
        <Input
          type="text"
          name="description"
          control={form.control}
          onChange={updateModalModel}
          placeholder={translate('description.placeholder')}
          isDisabled={isSubmitting}
        />
      </FormControl>
      <FormControl label={translate('key.label')}>
        <Input
          type="text"
          name="key"
          control={form.control}
          onChange={updateModalModel}
          placeholder={translate('key.placeholder')}
          isRequired={true}
          isDisabled={isSubmitting}
        />
      </FormControl>
      <FormRow>
        <FormControl label={translate('provider.label')}>
          <Select
            disabled={isSubmitting}
            name="provider"
            value={selectedProvider}
            onValueChange={(value) =>
              updateModalModel({
                currentTarget: { name: 'provider', value },
                target: { name: 'provider', value },
              } as ChangeEvent<HTMLSelectElement>)
            }
          >
            <SelectTrigger aria-label={translate('provider.label')}>
              <SelectValue placeholder={translate('provider.placeholder')}>
                {(state) =>
                  state.placeholder || !selectedProvider ? (
                    translate('provider.placeholder')
                  ) : (
                    <Badge
                      colors={getModelProviderBadgeColors(selectedProvider)}
                      variant="custom"
                    >
                      {getModelProviderLabel(selectedProvider)}
                    </Badge>
                  )
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {modelProviders.map((provider) => (
                <SelectItem key={provider} value={provider}>
                  <Badge
                    colors={getModelProviderBadgeColors(provider)}
                    variant="custom"
                  >
                    {getModelProviderLabel(provider)}
                  </Badge>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormControl>

        <FormControl label={translate('category.label')}>
          <Select
            disabled={isSubmitting}
            name="category"
            value={selectedCategory}
            onValueChange={(value) =>
              updateModalModel({
                currentTarget: { name: 'category', value },
                target: { name: 'category', value },
              } as ChangeEvent<HTMLSelectElement>)
            }
          >
            <SelectTrigger aria-label={translate('category.label')}>
              <SelectValue placeholder={translate('category.placeholder')}>
                {(state) =>
                  state.placeholder || !selectedCategory ? (
                    translate('category.placeholder')
                  ) : (
                    <Badge
                      colors={getModelCategoryBadgeColors(selectedCategory)}
                      variant="custom"
                    >
                      {selectedCategory}
                    </Badge>
                  )
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {modelCategories.map((category) => (
                <SelectItem key={category} value={category}>
                  <Badge
                    colors={getModelCategoryBadgeColors(category)}
                    variant="custom"
                  >
                    {category}
                  </Badge>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormControl>
      </FormRow>
      <FormControl label={translate('cost.label')}>
        <Input
          type="number"
          name="cost"
          control={form.control}
          onChange={updateModalModel}
          placeholder={translate('cost.placeholder')}
          isRequired={true}
          isDisabled={isSubmitting}
        />
      </FormControl>
      {selectedCategory && STRENGTH_CATEGORIES.includes(selectedCategory) ? (
        <ModelStrengthsField
          isDisabled={isSubmitting}
          onToggle={onStrengthToggle}
          selected={selectedStrengths}
        />
      ) : null}
      {model && (
        <ModelProviderContractDetails
          contracts={providerContracts}
          isError={isProviderContractsError}
          isLoading={isProviderContractsLoading}
        />
      )}
      <ModalActions>
        <Button
          label={translate('cancel')}
          variant={ButtonVariant.SECONDARY}
          onClick={cancelModalModel}
          isLoading={isSubmitting}
        />

        <Button
          type="submit"
          label={model ? 'Update' : 'Add'}
          variant={ButtonVariant.DEFAULT}
          size={ButtonSize.LG}
          className="mb-4 md:mb-0"
          isLoading={isSubmitting}
          isDisabled={isSubmitting || !form.formState.isValid}
        />
      </ModalActions>
    </Form>
  );
}
