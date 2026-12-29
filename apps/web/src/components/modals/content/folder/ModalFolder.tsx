import { type FolderSchema, folderSchema } from '@genfeedai/client/schemas';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { ButtonVariant, ModalEnum, PageScope } from '@genfeedai/contracts';
import type { IBrand, IFolder } from '@genfeedai/contracts/interfaces';
import type { ModalFolderProps } from '@genfeedai/props/modals/modal.props';
import { FoldersService } from '@genfeedai/services/content/folders.service';
import { EnvironmentService } from '@genfeedai/services/core/environment.service';
import ModalActions from '@ui/modals/actions/ModalActions';
import ModalFormErrors from '@ui/modals/form-errors/ModalFormErrors';
import Modal from '@ui/modals/modal/Modal';
import { Button } from '@ui/primitives/button';
import FormControl from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { FormInput } from '@ui/primitives/input.form';
import { FormSelectField } from '@ui/primitives/select.form';
import { FormTextarea } from '@ui/primitives/textarea.form';

import { useTranslations } from 'next-intl';
import { type ChangeEvent, useCallback, useEffect, useMemo } from 'react';
import { useCrudModal } from '@/hooks/ui/use-crud-modal/use-crud-modal';

function buildFolderDefaultValues(
  propBrandId: string | undefined,
  scope: PageScope,
): FolderSchema {
  return {
    brandId: scope === PageScope.BRAND && propBrandId ? propBrandId : '',
    description: '',
    label: '',
    tags: [],
  };
}

/** Creates a folder; an existing folder is edited in the admin Folders list. */
export default function ModalFolder({
  onConfirm,
  brandId: propBrandId,
  scope = PageScope.BRAND,
}: ModalFolderProps) {
  const t = useTranslations('ui.folderFields');
  const translateCreate = useTranslations('ui.createModal');
  const { brands } = useBrand();
  const isManagerApp = EnvironmentService.currentApp === 'app';

  const defaultValues = useMemo(
    () => buildFolderDefaultValues(propBrandId, scope),
    [propBrandId, scope],
  );

  const { form, formRef, isSubmitting, onSubmit, closeModal } = useCrudModal<
    IFolder,
    FolderSchema
  >({
    defaultValues,
    entity: null,
    modalId: ModalEnum.FOLDER,
    onConfirm: (isRefreshing) => {
      onConfirm(isRefreshing);
    },
    schema: folderSchema,
    serviceFactory: (token) => FoldersService.getInstance(token),
    // Empty tags arrays are not a Prisma M2M write — drop them so create/update
    // does not send `tags: []` and 500.
    transformSubmitData: (formData) => {
      const { tags, ...rest } = formData;
      if (!Array.isArray(tags) || tags.length === 0) {
        return rest;
      }
      return formData;
    },
  });

  // Default the brand when the page is brand-scoped
  // use-effect-audit: ignore writes the loaded values into the form store
  useEffect(() => {
    if (scope === PageScope.BRAND && propBrandId) {
      form.setValue('brandId', propBrandId, { shouldValidate: true });
    }
  }, [form, propBrandId, scope]);

  const processKeyDownModalFolder = (
    e: React.KeyboardEvent<HTMLTextAreaElement>,
  ) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      if (!isSubmitting && form.formState.isValid) {
        onSubmit(e);
      }
    }
  };

  const updateModalFolder = (
    e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>,
  ) => {
    const { name, value } = e.target;
    form.setValue(name as keyof FolderSchema, value, { shouldValidate: true });
  };

  // Cancel, backdrop, and the header X all land here so the form never keeps
  // stale label/description values for the next open.
  const handleModalClose = useCallback(() => {
    closeModal();
  }, [closeModal]);

  return (
    <Modal
      id={ModalEnum.FOLDER}
      title={translateCreate('folder')}
      onClose={handleModalClose}
    >
      <Form ref={formRef} onSubmit={onSubmit}>
        <ModalFormErrors errors={form.formState.errors} />

        <FormControl label={t('label')}>
          <FormInput
            type="text"
            name="label"
            control={form.control}
            onChange={updateModalFolder}
            placeholder={t('labelPlaceholder')}
            isRequired={true}
            isDisabled={isSubmitting}
          />
        </FormControl>
        <FormControl label={t('description')}>
          <FormTextarea
            name="description"
            control={form.control}
            onChange={updateModalFolder}
            placeholder={t('descriptionPlaceholder')}
            isDisabled={isSubmitting}
            onKeyDown={processKeyDownModalFolder}
            rows={3}
          />
        </FormControl>

        {brands.length > 0 && !isManagerApp && (
          <FormControl label={t('brand')}>
            <FormSelectField
              name="brandId"
              control={form.control}
              onChange={updateModalFolder}
              isDisabled={isSubmitting}
            >
              <option value="">{t('brandNone')}</option>
              {brands.map((brand: IBrand) => (
                <option key={brand.id} value={brand.id}>
                  {brand.label}
                </option>
              ))}
            </FormSelectField>
          </FormControl>
        )}
        <ModalActions>
          <Button
            label={translateCreate('cancel')}
            variant={ButtonVariant.SECONDARY}
            onClick={handleModalClose}
            isLoading={isSubmitting}
          />

          <Button
            type="submit"
            label={translateCreate('create')}
            variant={ButtonVariant.DEFAULT}
            isLoading={isSubmitting}
            isDisabled={isSubmitting || !form.formState.isValid}
          />
        </ModalActions>
      </Form>
    </Modal>
  );
}
