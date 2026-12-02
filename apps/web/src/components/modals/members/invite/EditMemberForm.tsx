'use client';

import type { MemberEditSchema } from '@genfeedai/client/schemas';
import { ButtonVariant } from '@genfeedai/contracts';
import type { IBrand, IMember } from '@genfeedai/contracts/interfaces';
import {
  hasFormErrors,
  parseFormErrors,
} from '@helpers/ui/form-error/form-error.helper';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import { Form } from '@ui/primitives/form';
import { Check, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type {
  FormState,
  UseFormGetValues,
  UseFormSetValue,
} from 'react-hook-form';

export type EditMemberFormProps = {
  member: IMember;
  brands: IBrand[];
  formState: FormState<MemberEditSchema>;
  watchedBrands: string[];
  isSubmitting: boolean;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
  getValues: UseFormGetValues<MemberEditSchema>;
  setValue: UseFormSetValue<MemberEditSchema>;
  onCancel: () => void;
};

export default function EditMemberForm({
  member,
  brands,
  formState,
  watchedBrands,
  isSubmitting,
  onSubmit,
  getValues,
  setValue,
  onCancel,
}: EditMemberFormProps) {
  const translate = useTranslations('ui.modalInvite');

  return (
    <>
      <h3 className="font-semibold text-lg">{translate('editMemberBrands')}</h3>

      <div className="py-4">
        <p className="text-sm text-muted-foreground mb-4">
          {translate.rich('assignAccountsTo', {
            name: member.userFullName ?? '',
            strong: (chunks) => <strong>{chunks}</strong>,
          })}
        </p>

        <Form onSubmit={onSubmit}>
          {hasFormErrors(formState.errors) && (
            <Alert variant="destructive">
              <div className="space-y-1">
                {parseFormErrors(formState.errors).map((error) => (
                  <div key={error}>{error}</div>
                ))}
              </div>
            </Alert>
          )}

          <div className="w-full">
            <div>
              <span className="text-sm capitalize font-semibold">
                {translate('brands')}
              </span>
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto">
              {brands.map((brand: IBrand) => (
                <div key={brand.id} className="p-3 hover:bg-muted rounded-lg">
                  <Checkbox
                    name={`account-${brand.id}`}
                    label={
                      <span className="flex-1">
                        <div className="font-medium">{brand.label}</div>
                        {brand.slug && (
                          <div className="text-sm text-muted-foreground">
                            @{brand.slug}
                          </div>
                        )}
                      </span>
                    }
                    isChecked={watchedBrands.includes(brand.id)}
                    onChange={(e) => {
                      const currentBrands = getValues('brandIds');
                      if (e.target.checked) {
                        setValue('brandIds', [...currentBrands, brand.id]);
                      } else {
                        setValue(
                          'brandIds',
                          currentBrands.filter((id) => id !== brand.id),
                        );
                      }
                    }}
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button
              label={
                <>
                  <X /> {translate('cancel')}
                </>
              }
              variant={ButtonVariant.GHOST}
              onClick={onCancel}
              isDisabled={isSubmitting}
            />

            <Button
              type="submit"
              label={
                <>
                  <Check /> {translate('save')}
                </>
              }
              variant={ButtonVariant.DEFAULT}
              isLoading={isSubmitting}
              isDisabled={isSubmitting}
            />
          </div>
        </Form>
      </div>
    </>
  );
}
