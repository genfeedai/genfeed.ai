import ModalActions from '@components/modals/actions/ModalActions';
import Modal from '@components/modals/modal/Modal';
import { type RoleSchema, roleSchema } from '@genfeedai/client/schemas';
import { ButtonVariant, ModalEnum } from '@genfeedai/contracts';
import type { IRole } from '@genfeedai/contracts/interfaces';
import {
  hasFormErrors,
  parseFormErrors,
} from '@helpers/ui/form-error/form-error.helper';
import type { ModalRoleProps } from '@props/modals/modal.props';
import { RolesService } from '@services/organization/roles.service';
import { normalizeElementKey } from '@ui/display/element-scope-badge/element-row-sidebar';
import FormControl from '@ui/forms/base/form-control/FormControl';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Form } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';
import Spinner from '@ui/primitives/spinner';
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
        {hasFormErrors(form.formState.errors) && (
          <Alert variant="destructive">
            <div className="space-y-1">
              {parseFormErrors(form.formState.errors).map((error) => (
                <div key={error}>{error}</div>
              ))}
            </div>
          </Alert>
        )}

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

        <FormControl label={fieldsT('key')}>
          <Input
            type="text"
            {...form.register('key')}
            name="key"
            onChange={updateRoleField}
            placeholder={fieldsT('keyPlaceholder')}
            required
            disabled={isSubmitting}
          />
          <p className="text-xs text-foreground/70 mt-1">
            {fieldsT('keyHint')}
          </p>
        </FormControl>

        <FormControl label={fieldsT('primaryColor')}>
          <Input
            type="text"
            {...form.register('primaryColor')}
            name="primaryColor"
            onChange={updateRoleField}
            placeholder={fieldsT('primaryColorPlaceholder')}
            required
            disabled={isSubmitting}
          />
          <p className="text-xs text-foreground/70 mt-1">
            {fieldsT('primaryColorHint')}
          </p>
        </FormControl>

        <ModalActions>
          <Button
            variant={ButtonVariant.SECONDARY}
            type="button"
            onClick={() => closeModal()}
            disabled={isSubmitting}
          >
            {isSubmitting ? <Spinner /> : null}
            {t('cancel')}
          </Button>

          <Button
            type="submit"
            variant={ButtonVariant.DEFAULT}
            disabled={isSubmitting || !form.formState.isValid}
          >
            {isSubmitting ? <Spinner /> : null}
            {t('create')}
          </Button>
        </ModalActions>
      </Form>
    </Modal>
  );
}
