import {
  type ElementStyleSchema,
  elementStyleSchema,
} from '@genfeedai/client/schemas';
import { ButtonSize, ButtonVariant, ModalEnum } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { IElementStyle } from '@genfeedai/contracts/interfaces';
import {
  hasFormErrors,
  parseFormErrors,
} from '@genfeedai/helpers/ui/form-error/form-error.helper';
import type { ModalCreateProps } from '@genfeedai/props/modals/modal.props';
import { StylesService } from '@genfeedai/services/elements/styles.service';
import { normalizeElementKey } from '@ui/display/element-scope-badge/element-row-sidebar';
import ModalActions from '@ui/modals/actions/ModalActions';
import Modal from '@ui/modals/modal/Modal';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import FormControl from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';
import { useTranslations } from 'next-intl';
import type { ChangeEvent } from 'react';
import ElementPlatformFields from '@/components/modals/elements/shared/ElementPlatformFields';
import { useCrudModal } from '@/hooks/ui/use-crud-modal/use-crud-modal';

export default function ModalStyle({ onConfirm, onClose }: ModalCreateProps) {
  const translate = useTranslations('ui.modalStyle');

  const t = useTranslations('ui.createModal');
  const { form, formRef, isSubmitting, onSubmit, closeModal } = useCrudModal<
    IElementStyle,
    ElementStyleSchema
  >({
    defaultValues: {
      isActive: true,
      sortOrder: 0,
      description: '',
      key: '',
      label: '',
      models: [],
    },
    entity: null,
    modalId: ModalEnum.STYLE,
    onClose,
    onConfirm,
    schema: elementStyleSchema,
    serviceFactory: (token) => StylesService.getInstance(token),
  });

  const updateModalStyle = (
    e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>,
  ) => {
    const { name, value } = e.target;

    // Format key if key field changes
    if (name === 'key') {
      const formattedKey = normalizeElementKey(value);
      form.setValue('key', formattedKey, { shouldValidate: true });
    } else {
      form.setValue(name as keyof ElementStyleSchema, value, {
        shouldValidate: true,
      });
    }
  };

  return (
    <Modal id={ModalEnum.STYLE} title={t('style')}>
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

        <FormControl label={translate('label')}>
          <Input
            type="text"
            name="label"
            control={form.control}
            onChange={updateModalStyle}
            placeholder={translate('enterDisplayLabel')}
            isRequired={true}
            isDisabled={isSubmitting}
          />
        </FormControl>

        <FormControl label={translate('key')}>
          <Input
            type="text"
            name="key"
            control={form.control}
            onChange={updateModalStyle}
            placeholder={translate('lowercaseWithHyphens')}
            isRequired={true}
            isDisabled={isSubmitting}
          />
          <p className="text-xs text-foreground/70 mt-1">
            {translate('uniqueIdentifierLowercaseAlphanumericWith')}
          </p>
        </FormControl>

        <FormControl label={translate('models')}>
          <div className="flex gap-2 mb-2">
            <Button
              label={translate('selectAll')}
              variant={ButtonVariant.GHOST}
              size={ButtonSize.XS}
              isDisabled={isSubmitting}
              onClick={() => {
                const allModels = Object.values(MODEL_KEYS);
                form.setValue('models', allModels, {
                  shouldValidate: true,
                });

                // Force re-render by triggering form state update
                form.trigger('models');
              }}
            />

            <Button
              label={translate('selectNone')}
              variant={ButtonVariant.GHOST}
              size={ButtonSize.XS}
              isDisabled={isSubmitting}
              onClick={() => {
                form.setValue('models', [], {
                  shouldValidate: true,
                });

                // Force re-render by triggering form state update
                form.trigger('models');
              }}
            />
          </div>
          <div className="space-y-2 p-3 bg-tertiary max-h-48 overflow-y-auto">
            {Object.values(MODEL_KEYS).map((model: string) => (
              <Checkbox
                key={model}
                name={`model-${model}`}
                label={model}
                isChecked={form.watch('models')?.includes(model)}
                onChange={(e) => {
                  const checked = (e.target as HTMLInputElement).checked;
                  const current = form.getValues('models') || [];

                  if (checked) {
                    form.setValue('models', [...current, model], {
                      shouldValidate: true,
                    });
                  } else {
                    form.setValue(
                      'models',
                      current.filter((modelKey: string) => modelKey !== model),
                      { shouldValidate: true },
                    );
                  }
                }}
                isDisabled={isSubmitting}
              />
            ))}
          </div>
          <p className="text-xs text-foreground/70 mt-1">
            {translate('selectOneOrMoreModels')}
          </p>
        </FormControl>

        <FormControl label={translate('description')}>
          <Input
            name="description"
            control={form.control}
            onChange={updateModalStyle}
            placeholder={translate('enterDescriptionOptional')}
            isDisabled={isSubmitting}
          />
        </FormControl>

        <ElementPlatformFields
          isActive={form.watch('isActive') ?? true}
          isDisabled={isSubmitting}
          onIsActiveChange={(isActive) =>
            form.setValue('isActive', isActive, { shouldValidate: true })
          }
          onSortOrderChange={(sortOrder) =>
            form.setValue('sortOrder', sortOrder, { shouldValidate: true })
          }
          sortOrder={form.watch('sortOrder') ?? 0}
        />

        <ModalActions>
          <Button
            label={translate('cancel')}
            variant={ButtonVariant.SECONDARY}
            onClick={() => closeModal()}
            isLoading={isSubmitting}
          />

          <Button
            type="submit"
            label={t('create')}
            variant={ButtonVariant.DEFAULT}
            isLoading={isSubmitting}
            isDisabled={isSubmitting || !form.formState.isValid}
          />
        </ModalActions>
      </Form>
    </Modal>
  );
}
