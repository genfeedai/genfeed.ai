import { type LinkSchema, linkSchema } from '@genfeedai/client/schemas';
import {
  ButtonSize,
  ButtonVariant,
  LinkCategory,
  ModalEnum,
} from '@genfeedai/contracts';
import type { ILink } from '@genfeedai/contracts/interfaces';
import {
  hasFormErrors,
  parseFormErrors,
} from '@genfeedai/helpers/ui/form-error/form-error.helper';
import type { ModalBrandLinkProps } from '@genfeedai/props/modals/modal.props';
import { LinksService } from '@genfeedai/services/social/links.service';
import ModalActions from '@ui/modals/actions/ModalActions';
import Modal from '@ui/modals/modal/Modal';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import FormControl from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';
import { SelectField } from '@ui/primitives/select';
import { useTranslations } from 'next-intl';
import { type ChangeEvent, useEffect, useState } from 'react';
import { useCrudModal } from '@/hooks/ui/use-crud-modal/use-crud-modal';

/**
 * Manual brand links are non-OAuth destinations only.
 * Social profiles (X, IG, YouTube, …) come from connected accounts on
 * the brand's Profile — not free-typed Link rows.
 */
const LINK_CATEGORY_OPTIONS: Array<{
  labelKey: 'website' | 'other';
  value: LinkCategory;
}> = [
  { labelKey: 'website', value: LinkCategory.WEBSITE },
  { labelKey: 'other', value: LinkCategory.OTHER },
];

export default function ModalBrandLink({
  brandId,
  link,
  onConfirm,
}: ModalBrandLinkProps) {
  const translate = useTranslations('ui.modalBrandLink');

  const [validationError, setValidationError] = useState<string | null>(null);

  const {
    form,
    formRef,
    isSubmitting,
    onSubmit,
    closeModal,
    handleDelete: deleteModalBrandLink,
  } = useCrudModal<ILink, LinkSchema>({
    defaultValues: {
      brandId: brandId ?? '',
      category: LinkCategory.WEBSITE,
      label: '',
      url: '',
    },
    entity: link || null,
    modalId: ModalEnum.BRAND_LINK,
    onConfirm,
    schema: linkSchema,
    serviceFactory: (token) => LinksService.getInstance(token),
    transformSubmitData: (formData) => {
      if (!link && brandId) {
        return { ...formData, brandId };
      }
      return formData;
    },
  });

  // use-effect-audit: ignore writes the loaded values into the form store
  useEffect(() => {
    if (link) {
      const category =
        link.category === LinkCategory.OTHER
          ? LinkCategory.OTHER
          : LinkCategory.WEBSITE;
      form.setValue('brandId', brandId ?? '', { shouldValidate: true });
      form.setValue('label', link.label, { shouldValidate: true });
      form.setValue('category', category, { shouldValidate: true });
      form.setValue('url', link.url, { shouldValidate: true });
    }
  }, [link, brandId, form]);

  const updateModalBrandLink = (
    e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>,
  ) => {
    const { name, value } = e.target;
    form.setValue(name as Parameters<typeof form.setValue>[0], value, {
      shouldValidate: true,
    });
  };

  return (
    <Modal
      id={ModalEnum.BRAND_LINK}
      title={link ? 'Edit Link' : 'Add Link'}
      error={validationError}
      onClose={() => setValidationError(null)}
    >
      <Form ref={formRef} onSubmit={onSubmit}>
        {hasFormErrors(form.formState.errors) ? (
          <Alert variant="destructive">
            <div className="space-y-1">
              {parseFormErrors(form.formState.errors).map((error) => (
                <div key={error}>{error}</div>
              ))}
            </div>
          </Alert>
        ) : null}

        <FormControl label={translate('category')}>
          <SelectField
            name="category"
            control={form.control}
            onChange={updateModalBrandLink}
            isRequired={true}
            isDisabled={isSubmitting}
            placeholder={translate('selectACategory')}
          >
            {LINK_CATEGORY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {translate(option.labelKey)}
              </option>
            ))}
          </SelectField>
        </FormControl>

        <FormControl label={translate('label')}>
          <Input
            type="text"
            name="label"
            control={form.control}
            onChange={updateModalBrandLink}
            placeholder={translate('homepageDocsBlog')}
            isRequired={true}
            isDisabled={isSubmitting}
          />
        </FormControl>

        <FormControl label={translate('url')}>
          <Input
            type="url"
            name="url"
            control={form.control}
            onChange={updateModalBrandLink}
            placeholder={translate('httpsExampleCom')}
            isRequired={true}
            isDisabled={isSubmitting}
          />
        </FormControl>

        <ModalActions>
          <Button
            type="button"
            label={translate('cancel')}
            variant={ButtonVariant.SECONDARY}
            size={ButtonSize.SM}
            isDisabled={isSubmitting}
            onClick={() => closeModal()}
          />

          {link && deleteModalBrandLink ? (
            <Button
              type="button"
              label={translate('delete')}
              variant={ButtonVariant.DESTRUCTIVE}
              size={ButtonSize.SM}
              onClick={deleteModalBrandLink}
              isLoading={isSubmitting}
            />
          ) : null}

          <Button
            type="submit"
            label={link ? 'Update' : 'Add'}
            variant={ButtonVariant.DEFAULT}
            size={ButtonSize.SM}
            isLoading={isSubmitting}
            isDisabled={isSubmitting || !form.formState.isValid}
          />
        </ModalActions>
      </Form>
    </Modal>
  );
}
