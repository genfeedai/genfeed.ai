'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { resolveApiKeyPermissionScopes } from '@genfeedai/contracts/constants';
import type { ApiKeyPermissionLevel } from '@genfeedai/contracts/interfaces';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import Field from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { SelectField } from '@ui/primitives/select';
import { Stepper } from '@ui/primitives/stepper';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import type {
  ApiKeyCreateDialogProps,
  ProductApiKeyForm,
} from '@/features/settings/props/api-keys-content.props';
import ApiKeyPermissionEditor from './api-key-permission-editor';
import {
  API_KEY_PRESETS,
  type ApiKeyPresetId,
  matchApiKeyPreset,
} from './api-keys.util';

const STEP_IDS = ['name', 'content', 'publishing', 'scope'] as const;
const CONTENT_GROUP_IDS = ['content', 'brands', 'models3d'];
const PUBLISHING_GROUP_IDS = ['publishing', 'insights'];

function createInitialForm(): ProductApiKeyForm {
  return {
    allowedIps: '',
    brandId: '',
    description: '',
    expiresAt: '',
    label: '',
    permissionLevels: API_KEY_PRESETS[0].levels,
    rateLimit: '',
  };
}

/**
 * Four short steps so no step scrolls: name, content permissions (with the
 * presets that fill them), publishing permissions, then brand and limits.
 */
export default function ApiKeyCreateDialog({
  brands,
  isCreating,
  onClose,
  onCreate,
}: ApiKeyCreateDialogProps) {
  const translate = useTranslations('common.settings.apiKeys');
  const [form, setForm] = useState<ProductApiKeyForm>(createInitialForm);
  const [step, setStep] = useState(0);
  const lastStep = STEP_IDS.length - 1;
  const hasScopes =
    resolveApiKeyPermissionScopes(form.permissionLevels).length > 0;
  const canContinue =
    step === 0 ? form.label.trim() !== '' : step === 2 ? hasScopes : true;

  const setField = (
    field: keyof Omit<ProductApiKeyForm, 'permissionLevels'>,
    value: string,
  ) => setForm((current) => ({ ...current, [field]: value }));

  const setLevel = (resourceId: string, level: ApiKeyPermissionLevel) =>
    setForm((current) => ({
      ...current,
      permissionLevels: { ...current.permissionLevels, [resourceId]: level },
    }));

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (step < lastStep) {
      if (canContinue) setStep(step + 1);
      return;
    }
    if (!hasScopes || isCreating) return;
    void onCreate(form);
  };

  const selectedPreset = matchApiKeyPreset(form.permissionLevels);

  return (
    <Dialog onOpenChange={(open) => (open ? undefined : onClose())} open>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{translate('create.title')}</DialogTitle>
          <DialogDescription>
            {translate('create.description')}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Form onSubmit={handleSubmit}>
            <Stepper
              currentStep={step}
              steps={STEP_IDS.map((id) => ({
                id,
                label: translate(`create.steps.${id}`),
              }))}
            />
            {step === 0 ? (
              <Field
                htmlFor="api-key-name"
                isRequired
                label={translate('fields.keyName')}
              >
                <Input
                  autoFocus
                  id="api-key-name"
                  onChange={(event) => setField('label', event.target.value)}
                  placeholder={translate('fields.keyNamePlaceholder')}
                  value={form.label}
                />
              </Field>
            ) : null}
            {step === 1 ? (
              <>
                <Field label={translate('fields.scopePreset')}>
                  <OptionTileGroup<ApiKeyPresetId>
                    ariaLabel={translate('fields.scopePreset')}
                    columns={3}
                    onValueChange={(presetId) => {
                      const preset = API_KEY_PRESETS.find(
                        (entry) => entry.id === presetId,
                      );
                      if (preset) {
                        setForm((current) => ({
                          ...current,
                          permissionLevels: preset.levels,
                        }));
                      }
                    }}
                    value={selectedPreset}
                  >
                    {API_KEY_PRESETS.map((preset) => (
                      <OptionTile
                        description={translate(`presets.${preset.id}Hint`)}
                        key={preset.id}
                        layout="stack"
                        size="sm"
                        title={translate(`presets.${preset.id}`)}
                        value={preset.id}
                      />
                    ))}
                  </OptionTileGroup>
                </Field>
                <ApiKeyPermissionEditor
                  groupIds={CONTENT_GROUP_IDS}
                  levels={form.permissionLevels}
                  onLevelChange={setLevel}
                />
              </>
            ) : null}
            {step === 2 ? (
              <ApiKeyPermissionEditor
                groupIds={PUBLISHING_GROUP_IDS}
                levels={form.permissionLevels}
                onLevelChange={setLevel}
              />
            ) : null}
            {step === 3 ? (
              <>
                {brands.length > 1 ? (
                  <SelectField
                    label={translate('fields.brandAccess')}
                    name="api-key-brand-access"
                    onChange={(event) =>
                      setField('brandId', event.target.value)
                    }
                    value={form.brandId}
                  >
                    <option value="">{translate('fields.allBrands')}</option>
                    {brands.map((brand) => (
                      <option key={brand.id} value={brand.id}>
                        {translate('fields.onlyBrand', { brand: brand.label })}
                      </option>
                    ))}
                  </SelectField>
                ) : null}
                <div className="grid gap-3 md:grid-cols-2">
                  <Field
                    htmlFor="api-key-expires"
                    label={translate('fields.expires')}
                  >
                    <Input
                      id="api-key-expires"
                      onChange={(event) =>
                        setField('expiresAt', event.target.value)
                      }
                      type="date"
                      value={form.expiresAt}
                    />
                  </Field>
                  <Field
                    htmlFor="api-key-rate-limit"
                    label={translate('fields.rateLimit')}
                  >
                    <Input
                      id="api-key-rate-limit"
                      min="1"
                      onChange={(event) =>
                        setField('rateLimit', event.target.value)
                      }
                      placeholder={translate('fields.rateLimitPlaceholder')}
                      type="number"
                      value={form.rateLimit}
                    />
                  </Field>
                  <Field
                    htmlFor="api-key-allowed-ips"
                    label={translate('fields.allowedIps')}
                  >
                    <Input
                      id="api-key-allowed-ips"
                      onChange={(event) =>
                        setField('allowedIps', event.target.value)
                      }
                      placeholder={translate('fields.allowedIpsPlaceholder')}
                      value={form.allowedIps}
                    />
                  </Field>
                  <Field
                    htmlFor="api-key-description"
                    label={translate('fields.description')}
                  >
                    <Input
                      id="api-key-description"
                      onChange={(event) =>
                        setField('description', event.target.value)
                      }
                      placeholder={translate('fields.descriptionPlaceholder')}
                      value={form.description}
                    />
                  </Field>
                </div>
              </>
            ) : null}
            <DialogFooter>
              {step === 0 ? (
                <Button
                  label={translate('actions.cancel')}
                  onClick={onClose}
                  size={ButtonSize.SM}
                  variant={ButtonVariant.GHOST}
                />
              ) : (
                <Button
                  label={translate('actions.back')}
                  onClick={() => setStep(step - 1)}
                  size={ButtonSize.SM}
                  variant={ButtonVariant.GHOST}
                />
              )}
              <Button
                isDisabled={!canContinue || (step === lastStep && !hasScopes)}
                isLoading={isCreating}
                label={
                  step === lastStep
                    ? translate('actions.create')
                    : translate('actions.continue')
                }
                size={ButtonSize.SM}
                type="submit"
              />
            </DialogFooter>
          </Form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
