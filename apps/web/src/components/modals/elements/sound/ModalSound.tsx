'use client';

import {
  type SoundElementSchema,
  soundElementSchema,
} from '@genfeedai/client/schemas';
import { ButtonVariant, ModalEnum, ModelCategory } from '@genfeedai/contracts';
import type { ISound } from '@genfeedai/contracts/interfaces';
import type { ModalSoundProps } from '@genfeedai/props/modals/modal.props';
import { SoundsService } from '@genfeedai/services/elements/sounds.service';
import { normalizeElementKey } from '@ui/display/element-scope-badge/element-row-sidebar';
import ModalActions from '@ui/modals/actions/ModalActions';
import Modal from '@ui/modals/modal/Modal';
import { Button } from '@ui/primitives/button';
import { FormCheckbox } from '@ui/primitives/checkbox.form';
import FormControl from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { FormInput } from '@ui/primitives/input.form';
import { FormSelectField } from '@ui/primitives/select.form';

import { useTranslations } from 'next-intl';
import type { ChangeEvent } from 'react';
import ElementPlatformFields from '@/components/modals/elements/shared/ElementPlatformFields';
import { useCrudModal } from '@/hooks/ui/use-crud-modal/use-crud-modal';

export default function ModalSound({ onConfirm }: ModalSoundProps) {
  const translate = useTranslations('ui.modalSound');

  const t = useTranslations('ui.createModal');
  const { form, formRef, isSubmitting, onSubmit, closeModal } = useCrudModal<
    ISound,
    SoundElementSchema
  >({
    defaultValues: {
      description: '',
      isActive: true,
      key: '',
      sortOrder: 0,
      label: '',
    },
    entity: null,
    modalId: ModalEnum.SOUND,
    onConfirm,
    schema: soundElementSchema,
    serviceFactory: (token) => SoundsService.getInstance(token),
  });

  const updateModalSound = (
    e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>,
  ) => {
    const { name, value } = e.target;

    // Format key if key field changes
    if (name === 'key') {
      const formattedKey = normalizeElementKey(value);
      form.setValue('key', formattedKey, { shouldValidate: true });
    } else {
      form.setValue(name as keyof SoundElementSchema, value, {
        shouldValidate: true,
      });
    }
  };

  return (
    <Modal id={ModalEnum.SOUND} title={t('sound')}>
      <Form ref={formRef} onSubmit={onSubmit}>
        <FormControl label={translate('label')}>
          <FormInput
            type="text"
            name="label"
            control={form.control}
            onChange={updateModalSound}
            placeholder={translate('enterDisplayLabel')}
            isRequired={true}
            isDisabled={isSubmitting}
          />
        </FormControl>

        <FormControl
          label={translate('key')}
          helpText={translate('uniqueIdentifierLowercaseAlphanumericWith')}
        >
          <FormInput
            type="text"
            name="key"
            control={form.control}
            onChange={updateModalSound}
            placeholder={translate('lowercaseWithHyphens')}
            isRequired={true}
            isDisabled={isSubmitting}
          />
        </FormControl>

        <FormControl
          label={translate('type')}
          helpText={translate('modelTypeThisSoundApplies')}
        >
          <FormSelectField
            name="type"
            control={form.control}
            onChange={updateModalSound}
            isDisabled={isSubmitting}
            isRequired={true}
            placeholder={translate('selectAType')}
          >
            <option value={ModelCategory.VIDEO}>{translate('video')}</option>
            <option value={ModelCategory.IMAGE}>{translate('image')}</option>
            <option value={ModelCategory.TEXT}>{translate('textVoice')}</option>
            <option value={ModelCategory.MUSIC}>{translate('music')}</option>
          </FormSelectField>
        </FormControl>

        <FormControl label={translate('description')}>
          <FormInput
            name="description"
            control={form.control}
            onChange={updateModalSound}
            placeholder={translate('enterDescriptionOptional')}
            isDisabled={isSubmitting}
          />
        </FormControl>

        <div className="flex flex-col gap-1.5">
          <FormCheckbox
            name="isActive"
            control={form.control}
            label={translate('automaticallySelectThisSound')}
            isDisabled={isSubmitting}
          />
          <p className="text-xs text-foreground/70">
            {translate('whenEnabledThisSoundWill')}
          </p>
        </div>

        <ElementPlatformFields
          isDisabled={isSubmitting}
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
