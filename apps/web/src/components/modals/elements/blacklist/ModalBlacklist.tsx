import {
  type ElementBlacklistSchema,
  elementBlacklistSchema,
} from '@genfeedai/client/schemas';
import { ButtonVariant, ModalEnum, ModelCategory } from '@genfeedai/contracts';
import {
  hasFormErrors,
  parseFormErrors,
} from '@genfeedai/helpers/ui/form-error/form-error.helper';
import type { ElementBlacklist } from '@genfeedai/models/elements/blacklist.model';
import type { ModalBlacklistProps } from '@genfeedai/props/modals/modal.props';
import { BlacklistsService } from '@genfeedai/services/elements/blacklists.service';
import { normalizeElementKey } from '@ui/display/element-scope-badge/element-row-sidebar';
import ModalActions from '@ui/modals/actions/ModalActions';
import Modal from '@ui/modals/modal/Modal';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import FormControl from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';
import { SelectField } from '@ui/primitives/select';
import { useTranslations } from 'next-intl';
import type { ChangeEvent } from 'react';
import ElementPlatformFields from '@/components/modals/elements/shared/ElementPlatformFields';
import { useCrudModal } from '@/hooks/ui/use-crud-modal/use-crud-modal';

export default function ModalBlacklist({
  onConfirm,
  onClose,
}: ModalBlacklistProps) {
  const translate = useTranslations('ui.modalBlacklist');

  const t = useTranslations('ui.createModal');
  const { form, formRef, isSubmitting, onSubmit, closeModal } = useCrudModal<
    ElementBlacklist,
    ElementBlacklistSchema
  >({
    defaultValues: {
      category: ModelCategory.VIDEO,
      description: '',
      isActive: true,
      isDefault: false,
      key: '',
      label: '',
      sortOrder: 0,
    },
    entity: null,
    modalId: ModalEnum.BLACKLIST,
    onClose,
    onConfirm,
    schema: elementBlacklistSchema,
    serviceFactory: (token) => BlacklistsService.getInstance(token),
  });

  const updateModalBlacklist = (
    e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>,
  ) => {
    const { name, value } = e.target;

    // Format key if key field changes
    if (name === 'key') {
      const formattedKey = normalizeElementKey(value);
      form.setValue('key', formattedKey, { shouldValidate: true });
    } else {
      form.setValue(name as Parameters<typeof form.setValue>[0], value, {
        shouldValidate: true,
      });
    }
  };

  return (
    <Modal id={ModalEnum.BLACKLIST} title={t('blacklist')}>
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
            onChange={updateModalBlacklist}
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
            onChange={updateModalBlacklist}
            placeholder={translate('lowercaseWithHyphens')}
            isRequired={true}
            isDisabled={isSubmitting}
          />

          <p className="text-xs text-foreground/70 mt-1">
            {translate('uniqueIdentifierLowercaseAlphanumericWith')}
          </p>
        </FormControl>

        <FormControl label={translate('type')}>
          <SelectField
            name="category"
            control={form.control}
            onChange={updateModalBlacklist}
            isDisabled={isSubmitting}
            isRequired={true}
            placeholder={translate('selectAType')}
          >
            <option value={ModelCategory.VIDEO}>{translate('video')}</option>
            <option value={ModelCategory.IMAGE}>{translate('image')}</option>
            <option value={ModelCategory.TEXT}>{translate('textVoice')}</option>
            <option value={ModelCategory.MUSIC}>{translate('music')}</option>
          </SelectField>

          <p className="text-xs text-foreground/70 mt-1">
            {translate('modelCategoryThisBlacklistApplies')}
          </p>
        </FormControl>

        <FormControl label={translate('description')}>
          <Input
            name="description"
            control={form.control}
            onChange={updateModalBlacklist}
            placeholder={translate('enterDescriptionOptional')}
            isDisabled={isSubmitting}
          />
        </FormControl>

        <div className="flex flex-col gap-1.5">
          <Checkbox
            name="isDefault"
            label={translate('automaticallySelectThisBlacklistItem')}
            isChecked={form.watch('isDefault')}
            onChange={(e) => {
              form.setValue('isDefault', e.target.checked, {
                shouldValidate: true,
              });
            }}
            isDisabled={isSubmitting}
          />
          <p className="text-xs text-foreground/70">
            {translate('whenEnabledThisBlacklistItem')}
          </p>
        </div>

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
