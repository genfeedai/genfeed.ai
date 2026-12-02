'use client';

import type { InviteMemberSchema } from '@genfeedai/client/schemas';
import { ButtonVariant } from '@genfeedai/contracts';
import type { IRole } from '@genfeedai/contracts/interfaces';
import {
  hasFormErrors,
  parseFormErrors,
} from '@helpers/ui/form-error/form-error.helper';
import ModalActions from '@ui/modals/actions/ModalActions';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import FormControl from '@ui/primitives/field';
import { Form, FormRow } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';
import { SelectField } from '@ui/primitives/select';
import { UserPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { RefObject } from 'react';
import type { Control, FormState } from 'react-hook-form';

export type InviteFormProps = {
  formRef: RefObject<HTMLFormElement | null>;
  control: Control<InviteMemberSchema>;
  formState: FormState<InviteMemberSchema>;
  roles: IRole[];
  isLoadingRoles: boolean;
  isSubmitting: boolean;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
  onSetRole: (value: string) => void;
  onCancel: () => void;
};

export default function InviteForm({
  formRef,
  control,
  formState,
  roles,
  isLoadingRoles,
  isSubmitting,
  onSubmit,
  onSetRole,
  onCancel,
}: InviteFormProps) {
  const translate = useTranslations('ui.modalInvite');

  return (
    <Form ref={formRef} onSubmit={onSubmit}>
      {hasFormErrors(formState.errors) && (
        <Alert variant="destructive">
          <div className="space-y-1">
            {parseFormErrors(formState.errors).map((error) => (
              <div key={error}>{error}</div>
            ))}
          </div>
        </Alert>
      )}

      <FormControl label={translate('emailAddress')}>
        <Input
          name="email"
          type="email"
          autoComplete="off"
          placeholder={translate('memberExampleCom')}
          control={control}
        />
      </FormControl>

      <FormRow>
        <FormControl label={translate('firstName')}>
          <Input
            autoComplete="off"
            name="firstName"
            placeholder={translate('john')}
            control={control}
          />
        </FormControl>

        <FormControl label={translate('lastName')}>
          <Input
            autoComplete="off"
            name="lastName"
            placeholder={translate('doe')}
            control={control}
          />
        </FormControl>
      </FormRow>

      <FormControl label={translate('role')}>
        <SelectField
          name="roleId"
          control={control}
          onChange={(e) => onSetRole(e.target.value)}
          isDisabled={isLoadingRoles}
        >
          {roles.map((role) => (
            <option key={role.id} value={role.id}>
              {role.label}
            </option>
          ))}
        </SelectField>
      </FormControl>

      <ModalActions>
        <Button
          label={translate('cancel')}
          variant={ButtonVariant.SECONDARY}
          onClick={onCancel}
        />

        <Button
          type="submit"
          label={
            <>
              <UserPlus /> {translate('sendInvitation')}
            </>
          }
          variant={ButtonVariant.DEFAULT}
          isLoading={isSubmitting}
          isDisabled={!formState.isValid || isLoadingRoles}
        />
      </ModalActions>
    </Form>
  );
}
