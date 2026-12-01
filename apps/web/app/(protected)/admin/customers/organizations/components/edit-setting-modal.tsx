import ModalActions from '@components/modals/actions/ModalActions';
import Modal from '@components/modals/modal/Modal';
import { ButtonVariant, ModalEnum } from '@genfeedai/contracts';
import { closeModal } from '@helpers/ui/modal/modal.helper';
import { Button } from '@ui/primitives/button';
import Field from '@ui/primitives/field';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import { Switch } from '@ui/primitives/switch';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type {
  EditSettingModalProps,
  SettingInputProps,
} from '@/features/admin/props/organization-settings.props';

const inputClassName =
  'flex h-10 w-full border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-hidden focus-visible:border-foreground/50 disabled:cursor-not-allowed disabled:opacity-50';

function SettingInput({
  label,
  type,
  editedValue,
  isSaving,
  onBooleanToggle,
  onScalarChange,
}: SettingInputProps) {
  const translate = useTranslations(
    'pages.adminOrganizationReleases.editModal',
  );

  switch (type) {
    case 'boolean':
      return (
        <Field label={label}>
          <Label className="flex items-center gap-3 cursor-pointer font-normal leading-normal">
            <Switch
              checked={!!editedValue}
              onCheckedChange={onBooleanToggle}
              isDisabled={isSaving}
              aria-label={translate('toggle', { label })}
            />
            <span>{translate(editedValue ? 'enabled' : 'disabled')}</span>
          </Label>
        </Field>
      );
    case 'number':
      return (
        <Field label={label}>
          <Input
            type="number"
            className={inputClassName}
            value={editedValue as number}
            onChange={onScalarChange}
            disabled={isSaving}
          />
        </Field>
      );
    case 'string':
      return (
        <Field label={label}>
          <Input
            type="text"
            className={inputClassName}
            value={editedValue as string}
            onChange={onScalarChange}
            disabled={isSaving}
          />
        </Field>
      );
    case 'array':
      return (
        <Field label={label}>
          <div className="text-sm text-foreground/70">
            {translate('arrayUnsupported')}
          </div>
        </Field>
      );
  }
}

export function EditSettingModal({
  label,
  value,
  type,
  onSave,
  onCancel,
}: EditSettingModalProps) {
  const translate = useTranslations(
    'pages.adminOrganizationReleases.editModal',
  );
  const [editedValue, setEditedValue] = useState<unknown>(value);
  const [isSaving, setIsSaving] = useState(false);

  const closeEditModal = useCallback(() => {
    closeModal(ModalEnum.EDIT_SETTING);
    onCancel();
  }, [onCancel]);

  const handleSave = useCallback(async () => {
    setIsSaving(true);
    try {
      await onSave(editedValue);
      closeEditModal();
    } catch {
      // Errors handled by parent
    } finally {
      setIsSaving(false);
    }
  }, [editedValue, onSave, closeEditModal]);

  const updateScalarSettingValue = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      if (type === 'number') {
        setEditedValue(Number(e.target.value));
      } else {
        setEditedValue(e.target.value);
      }
    },
    [type],
  );

  const handleBooleanToggle = useCallback(() => {
    setEditedValue((prev: unknown) => !prev);
  }, []);

  return (
    <Modal id={ModalEnum.EDIT_SETTING} title={translate('title', { label })}>
      <div className="space-y-4">
        <SettingInput
          label={label}
          type={type}
          editedValue={editedValue}
          isSaving={isSaving}
          onBooleanToggle={handleBooleanToggle}
          onScalarChange={updateScalarSettingValue}
        />

        <ModalActions>
          <Button
            label={translate('cancel')}
            variant={ButtonVariant.SECONDARY}
            onClick={closeEditModal}
            isDisabled={isSaving}
          />
          <Button
            label={translate('save')}
            variant={ButtonVariant.DEFAULT}
            onClick={handleSave}
            isLoading={isSaving}
            isDisabled={isSaving || editedValue === value}
          />
        </ModalActions>
      </div>
    </Modal>
  );
}
