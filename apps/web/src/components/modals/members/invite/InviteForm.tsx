'use client';

import type { InviteMemberSchema } from '@genfeedai/client/schemas';
import { isSelfHostedDeployment } from '@genfeedai/config/deployment';
import { ButtonVariant } from '@genfeedai/contracts';
import { hasAllBrandAccess } from '@genfeedai/contracts/constants';
import type { IBrand, IRole } from '@genfeedai/contracts/interfaces';
import ModalActions from '@ui/modals/actions/ModalActions';
import ModalFormErrors from '@ui/modals/form-errors/ModalFormErrors';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import FormControl from '@ui/primitives/field';
import { Form, FormRow } from '@ui/primitives/form';
import { InlineMessage } from '@ui/primitives/inline-message';
import { FormInput } from '@ui/primitives/input.form';
import { FormSelectField } from '@ui/primitives/select.form';

import { UserPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { RefObject } from 'react';
import type { Control, FormState } from 'react-hook-form';

export type InviteFormProps = {
  formRef: RefObject<HTMLFormElement | null>;
  control: Control<InviteMemberSchema>;
  formState: FormState<InviteMemberSchema>;
  roles: IRole[];
  brands: IBrand[];
  selectedBrandIds: string[];
  invitedRoleKey: string | undefined;
  isLoadingRoles: boolean;
  isSubmitting: boolean;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
  onSetRole: (value: string) => void;
  onToggleBrand: (brandId: string, isChecked: boolean) => void;
  onToggleAllBrands: (isChecked: boolean) => void;
  onCancel: () => void;
};

export default function InviteForm({
  formRef,
  control,
  formState,
  roles,
  brands,
  selectedBrandIds,
  invitedRoleKey,
  isLoadingRoles,
  isSubmitting,
  onSubmit,
  onSetRole,
  onToggleBrand,
  onToggleAllBrands,
  onCancel,
}: InviteFormProps) {
  const translate = useTranslations('ui.modalInvite');
  const isSelfHosted = isSelfHostedDeployment();
  const roleHasAllBrands = hasAllBrandAccess(invitedRoleKey);
  // A hosted member outside owner and admin reaches only the brands picked
  // here; an organization with no brand yet has none to pick.
  const isBrandChoiceMissing =
    !isSelfHosted &&
    !roleHasAllBrands &&
    brands.length > 0 &&
    selectedBrandIds.length === 0;
  const brandsHint = isSelfHosted
    ? translate('selfHostedBrandsHint')
    : roleHasAllBrands
      ? translate('adminBrandsHint')
      : translate('newBrandsHint');

  return (
    <Form ref={formRef} onSubmit={onSubmit}>
      <ModalFormErrors errors={formState.errors} />

      <FormControl label={translate('emailAddress')}>
        <FormInput
          name="email"
          type="email"
          autoComplete="off"
          placeholder={translate('memberExampleCom')}
          control={control}
        />
      </FormControl>

      <FormRow>
        <FormControl label={translate('firstName')}>
          <FormInput
            autoComplete="off"
            name="firstName"
            placeholder={translate('john')}
            control={control}
          />
        </FormControl>

        <FormControl label={translate('lastName')}>
          <FormInput
            autoComplete="off"
            name="lastName"
            placeholder={translate('doe')}
            control={control}
          />
        </FormControl>
      </FormRow>

      <FormControl label={translate('role')}>
        <FormSelectField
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
        </FormSelectField>
      </FormControl>

      {brands.length > 0 && (
        <FormControl label={translate('brands')}>
          {!isSelfHosted ? (
            <Checkbox
              name="invite-all-brands"
              label={translate('allBrands')}
              isChecked={brands.every((brand) =>
                selectedBrandIds.includes(brand.id),
              )}
              onChange={(e) => onToggleAllBrands(e.target.checked)}
            />
          ) : null}
          <div className="max-h-48 space-y-1 overflow-y-auto">
            {brands.map((brand) => (
              <Checkbox
                key={brand.id}
                name={`invite-brand-${brand.id}`}
                label={brand.label}
                isChecked={selectedBrandIds.includes(brand.id)}
                onChange={(e) => onToggleBrand(brand.id, e.target.checked)}
              />
            ))}
          </div>
          <InlineMessage tone="muted">{brandsHint}</InlineMessage>
          {isBrandChoiceMissing ? (
            <InlineMessage tone="muted">{translate('pickBrand')}</InlineMessage>
          ) : null}
        </FormControl>
      )}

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
          isDisabled={
            !formState.isValid || isLoadingRoles || isBrandChoiceMissing
          }
        />
      </ModalActions>
    </Form>
  );
}
