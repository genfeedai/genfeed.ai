'use client';

import type { TrainingSchema } from '@genfeedai/client/schemas';
import { ButtonVariant, TrainingCategory } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import FormControl from '@ui/primitives/field';
import { Input } from '@ui/primitives/input';
import { OptionSelect } from '@ui/primitives/option-select';
import { Image, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { DropzoneInputProps, DropzoneRootProps } from 'react-dropzone';
import type { Control, FieldErrors, UseFormWatch } from 'react-hook-form';

type TrainingFormInputsProps = {
  control: Control<TrainingSchema>;
  errors: FieldErrors<TrainingSchema>;
  watch: UseFormWatch<TrainingSchema>;
  isSubmitting: boolean;
  filesCount: number;
  maxFiles: number;
  maxSize: number;
  isDragActive: boolean;
  getRootProps: (props?: DropzoneRootProps) => DropzoneRootProps;
  getInputProps: (props?: DropzoneInputProps) => DropzoneInputProps;
  onGenerateRandomTrigger: () => void;
  onCategoryChange: (value: TrainingCategory) => void;
  onStepsChange: (value: number) => void;
};

export default function TrainingFormInputs({
  control,
  errors,
  watch,
  isSubmitting,
  filesCount,
  maxFiles,
  maxSize,
  isDragActive,
  getRootProps,
  getInputProps,
  onGenerateRandomTrigger,
  onCategoryChange,
  onStepsChange,
}: TrainingFormInputsProps) {
  const translate = useTranslations('ui.modalTraining');

  return (
    <div className="space-y-4 mt-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <FormControl
          label={translate('label')}
          error={errors.label?.message}
          isRequired
        >
          <Input
            name="label"
            type="text"
            placeholder={translate('eGMyCharacter')}
            control={control}
            className="h-10 border border-input px-3 w-full"
            isDisabled={isSubmitting}
          />
        </FormControl>

        <FormControl
          label={translate('descriptionOptional')}
          error={errors.description?.message}
        >
          <Input
            name="description"
            type="text"
            placeholder={translate('briefDescriptionOfTheTraining')}
            control={control}
            className="h-10 border border-input px-3 w-full"
            isDisabled={isSubmitting}
          />
        </FormControl>
      </div>

      <FormControl
        label={translate('triggerWord')}
        error={errors.trigger?.message}
        isRequired
      >
        <div className="flex w-full">
          <Input
            name="trigger"
            type="text"
            placeholder={translate('eGXq7z')}
            control={control}
            className="h-10 border border-input px-3 flex-1"
            isDisabled={isSubmitting}
          />

          <Button
            icon={<RefreshCw />}
            onClick={onGenerateRandomTrigger}
            isDisabled={isSubmitting}
            tooltip={translate('generateRandomTrigger')}
            tooltipPosition="left"
            variant={ButtonVariant.SECONDARY}
            className=" border-l-0"
          />
        </div>
      </FormControl>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <FormControl
          label={translate('category')}
          isRequired
          error={errors.category?.message}
        >
          <OptionSelect
            ariaLabel={translate('category')}
            className="w-full"
            isDisabled={isSubmitting}
            options={[
              { label: translate('subject'), value: TrainingCategory.SUBJECT },
              { label: translate('style'), value: TrainingCategory.STYLE },
            ]}
            onValueChange={(value) =>
              onCategoryChange(value as TrainingCategory)
            }
            value={watch('category')}
          />
        </FormControl>

        <FormControl
          label={translate('trainingSteps')}
          error={errors.steps?.message}
          helpText="More steps = better quality, higher cost"
        >
          <OptionSelect
            ariaLabel={translate('steps')}
            className="w-full"
            isDisabled={isSubmitting}
            options={[
              { label: translate('n1000Low'), value: '1000' },
              { label: translate('n2000Medium'), value: '2000' },
              { label: translate('n3000Default'), value: '3000' },
              { label: translate('n4000High'), value: '4000' },
              { label: translate('n5000Best'), value: '5000' },
            ]}
            onValueChange={(value) => onStepsChange(Number(value))}
            value={String(watch('steps'))}
          />
        </FormControl>
      </div>

      <div className="space-y-2">
        <h4 className="text-sm font-semibold">
          {translate('trainingImages', { count: filesCount, max: maxFiles })}
        </h4>

        <div
          {...getRootProps({
            className: `file-uploader !max-w-full bg-primary/10 border-primary/10 border-2 border-dashed p-4 text-center cursor-pointer transition-[border-color,background-color] ${
              isDragActive ? 'border-primary bg-primary/20' : ''
            }`,
          })}
        >
          <Input type="file" {...getInputProps({ name: 'file' })} />
          <div className="flex flex-col items-center gap-2">
            <Image className="text-4xl opacity-50" />
            {isDragActive ? (
              <p className="text-sm">{translate('dropTheImagesHere')}</p>
            ) : (
              <>
                <p className="text-sm font-medium">
                  {translate('dropImagesHereOrClick')}
                </p>
                <p className="text-xs opacity-70">
                  {translate('uploadRequirements', {
                    max: maxFiles,
                    size: maxSize,
                  })}
                </p>
                <p className="text-xs opacity-70">
                  {translate('supportedJpgJpegPngWebp')}
                </p>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
