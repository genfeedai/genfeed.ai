import { type RoleSchema, roleSchema } from '@genfeedai/client/schemas';
import { ButtonVariant, ModalEnum } from '@genfeedai/contracts';
import type { IRole } from '@genfeedai/contracts/interfaces';
import type { ModalRoleProps } from '@props/modals/modal.props';
import { RolesService } from '@services/organization/roles.service';
import { normalizeElementKey } from '@ui/display/element-scope-badge/element-row-sidebar';
import FormControl from '@ui/forms/base/form-control/FormControl';
import ModalActions from '@ui/modals/actions/ModalActions';
import ModalFormErrors from '@ui/modals/form-errors/ModalFormErrors';
import Modal from '@ui/modals/modal/Modal';
import { Button } from '@ui/primitives/button';
import { Form } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';
import { useTranslations } from 'next-intl';
import type { ChangeEvent } from 'react';
import { useCrudModal } from '@/hooks/ui/use-crud-modal/use-crud-modal';

export default function ModalRole({ onConfirm }: ModalRoleProps) {
  const t = useTranslations('ui.createModal');
  const fieldsT = useTranslations('ui.roleModal');
  const { form, formRef, isSubmitting, onSubmit, closeModal } = useCrudModal<
    IRole,
    RoleSchema
  >({
    defaultValues: {
      key: '',
      label: '',
      primaryColor: '',
    },
    entity: null,
    modalId: ModalEnum.ROLE,
    onConfirm,
    schema: roleSchema,
    serviceFactory: (token: string) => RolesService.getInstance(token),
  });

  function updateRoleField(e: ChangeEvent<HTMLInputElement>): void {
    const { name, value } = e.target;

    if (name === 'key') {
      const formattedKey = normalizeElementKey(value);
      form.setValue('key', formattedKey, { shouldValidate: true });
      return;
    }

    form.setValue(name as keyof RoleSchema, value, { shouldValidate: true });
  }

  return (
    <Modal
      id={ModalEnum.ROLE}
      title={t('role')}
      onClose={() => closeModal(false)}
    >
      <Form ref={formRef} onSubmit={onSubmit}>
        <ModalFormErrors errors={form.formState.errors} />

        <FormControl label={fieldsT('label')}>
          <Input
            type="text"
            {...form.register('label')}
            name="label"
            onChange={updateRoleField}
            placeholder={fieldsT('labelPlaceholder')}
            required
            disabled={isSubmitting}
          />
        </FormControl>

        <FormControl label={fieldsT('key')} helpText={fieldsT('keyHint')}>
          <Input
            type="text"
            {...form.register('key')}
            name="key"
            onChange={updateRoleField}
            placeholder={fieldsT('keyPlaceholder')}
            required
            disabled={isSubmitting}
          />
        </FormControl>

        <FormControl
          label={fieldsT('primaryColor')}
          helpText={fieldsT('primaryColorHint')}
        >
          <Input
            type="text"
            {...form.register('primaryColor')}
            name="primaryColor"
            onChange={updateRoleField}
            placeholder={fieldsT('primaryColorPlaceholder')}
            required
            disabled={isSubmitting}
          />
        </FormControl>

        <ModalActions>
          <Button
            variant={ButtonVariant.SECONDARY}
            type="button"
            onClick={() => closeModal()}
            isLoading={isSubmitting}
            label={t('cancel')}
          />

          <Button
            type="submit"
            variant={ButtonVariant.DEFAULT}
            isLoading={isSubmitting}
            isDisabled={!form.formState.isValid}
            label={t('create')}
          />
        </ModalActions>
      </Form>
    </Modal>
  );
}
