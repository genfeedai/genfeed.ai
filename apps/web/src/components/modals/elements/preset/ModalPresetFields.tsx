'use client';

import { ModelCategory } from '@genfeedai/contracts';
import type { ModalPresetFieldsProps } from '@genfeedai/props/modals/modal.props';
import { FormCheckbox } from '@ui/primitives/checkbox.form';
import FormControl from '@ui/primitives/field';
import { FormRow } from '@ui/primitives/form';
import { FormInput } from '@ui/primitives/input.form';
import { FormSelectField } from '@ui/primitives/select.form';
import { FormTextarea } from '@ui/primitives/textarea.form';

import { useTranslations } from 'next-intl';
import TextareaLabelActions from '@/components/content/textarea-label-actions/TextareaLabelActions';

export default function ModalPresetFields({
  control,
  watchedDescription,
  isSubmitting,
  isCopying,
  isEnhancing,
  previousPrompt,
  onChange,
  onCopy,
  onEnhance,
  onUndo,
}: ModalPresetFieldsProps) {
  const t = useTranslations('ui.presetFields');
  return (
    <>
      <FormControl label={t('label')}>
        <FormInput
          type="text"
          name="label"
          control={control}
          onChange={onChange}
          placeholder={t('labelPlaceholder')}
          isRequired={true}
          isDisabled={isSubmitting}
        />
      </FormControl>

      <FormControl label={t('key')} helpText={t('keyHelp')}>
        <FormInput
          type="text"
          name="key"
          control={control}
          onChange={onChange}
          placeholder={t('keyPlaceholder')}
          isRequired={true}
          isDisabled={isSubmitting}
        />
      </FormControl>

      <FormControl label={t('type')}>
        <FormSelectField
          name="category"
          control={control}
          onChange={onChange}
          isRequired={true}
          isDisabled={isSubmitting}
        >
          {Object.values(ModelCategory).map((elementType) => (
            <option
              key={elementType}
              value={elementType}
              className="capitalize"
            >
              {elementType}
            </option>
          ))}
        </FormSelectField>
      </FormControl>

      <FormControl
        label={
          <TextareaLabelActions
            label={t('description')}
            onCopy={onCopy}
            onEnhance={onEnhance}
            onUndo={onUndo}
            showUndo={!!previousPrompt}
            isCopyDisabled={!watchedDescription || isCopying || isSubmitting}
            isEnhanceDisabled={
              !watchedDescription || isEnhancing || isSubmitting
            }
            isEnhancing={isEnhancing}
          />
        }
      >
        <FormTextarea
          name="description"
          control={control}
          onChange={onChange}
          placeholder={t('descriptionPlaceholder')}
          isDisabled={isSubmitting || isEnhancing}
        />
      </FormControl>
      <FormControl label={t('prompt')}>
        <FormTextarea
          name="prompt"
          control={control}
          onChange={onChange}
          isDisabled={isSubmitting}
          placeholder={t('promptPlaceholder')}
        />
      </FormControl>
      <FormRow>
        {(
          [
            ['aspectRatio', t('aspectRatio'), t('aspectRatioPlaceholder')],
            [
              'promptTemplate',
              t('promptTemplate'),
              t('promptTemplatePlaceholder'),
            ],
            ['style', t('style'), t('stylePlaceholder')],
            ['mood', t('mood'), t('moodPlaceholder')],
            ['scene', t('scene'), t('scenePlaceholder')],
            ['camera', t('camera'), t('cameraPlaceholder')],
            ['lens', t('lens'), t('lensPlaceholder')],
            ['lighting', t('lighting'), t('lightingPlaceholder')],
            [
              'cameraMovement',
              t('cameraMovement'),
              t('cameraMovementPlaceholder'),
            ],
          ] as const
        ).map(([name, label, placeholder]) => (
          <FormControl key={name} label={label}>
            <FormInput
              name={name}
              control={control}
              onChange={onChange}
              placeholder={placeholder}
              isDisabled={isSubmitting}
            />
          </FormControl>
        ))}
        <FormControl label={t('duration')}>
          <FormInput
            type="number"
            min={0.01}
            max={3600}
            step="any"
            name="duration"
            control={control}
            onChange={onChange}
            isDisabled={isSubmitting}
          />
        </FormControl>
      </FormRow>
      <FormCheckbox
        name="isActive"
        label={t('active')}
        control={control}
        isDisabled={isSubmitting}
      />
    </>
  );
}
