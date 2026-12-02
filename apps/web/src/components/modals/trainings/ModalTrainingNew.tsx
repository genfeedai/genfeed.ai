'use client';

import { ButtonSize, ButtonVariant, ModalEnum } from '@genfeedai/contracts';
import type { ModalTrainingNewProps } from '@genfeedai/contracts/interfaces/training/modal-training-new.interface';
import {
  hasFormErrors,
  parseFormErrors,
} from '@genfeedai/helpers/ui/form-error/form-error.helper';
import ModalActions from '@ui/modals/actions/ModalActions';
import Modal from '@ui/modals/modal/Modal';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Form } from '@ui/primitives/form';
import { ArrowUp } from 'lucide-react';
import { useTranslations } from 'next-intl';
import TrainingFileList from './TrainingFileList';
import TrainingFormInputs from './TrainingFormInputs';
import { useModalTrainingNew } from './useModalTrainingNew';

export default function ModalTrainingNew({ onSuccess }: ModalTrainingNewProps) {
  const translate = useTranslations('ui.modalTraining');

  const {
    clearError,
    closeModalTrainingNew,
    completedCount,
    error,
    failedCount,
    fileStatuses,
    files,
    form,
    formRef,
    getInputProps,
    getRootProps,
    isDragActive,
    isSubmitting,
    maxFiles,
    maxSize,
    onSubmit,
    uploadingCount,
    generateRandomTrigger,
  } = useModalTrainingNew({ onSuccess });

  return (
    <Modal
      id={ModalEnum.TRAINING_UPLOAD}
      title={translate('createNewTraining')}
      error={error}
      onClose={clearError}
      modalBoxClassName="w-[80vw] max-w-[80vw]"
    >
      <Form ref={formRef} onSubmit={onSubmit}>
        {hasFormErrors(form.formState.errors) && (
          <Alert variant="destructive">
            <div className="space-y-1">
              {parseFormErrors(form.formState.errors).map((err) => (
                <div key={err}>{err}</div>
              ))}
            </div>
          </Alert>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 flex-1">
          <TrainingFormInputs
            control={form.control}
            errors={form.formState.errors}
            watch={form.watch}
            isSubmitting={isSubmitting}
            filesCount={files.length}
            maxFiles={maxFiles}
            maxSize={maxSize}
            isDragActive={isDragActive}
            getRootProps={getRootProps}
            getInputProps={getInputProps}
            onGenerateRandomTrigger={generateRandomTrigger}
            onCategoryChange={(value) =>
              form.setValue('category', value, { shouldValidate: true })
            }
            onStepsChange={(value) =>
              form.setValue('steps', value, { shouldValidate: true })
            }
          />

          <TrainingFileList
            files={files}
            fileStatuses={fileStatuses}
            maxSize={maxSize}
            completedCount={completedCount}
            uploadingCount={uploadingCount}
            failedCount={failedCount}
          />
        </div>

        <ModalActions>
          <Button
            label={translate('cancel')}
            variant={ButtonVariant.SECONDARY}
            size={ButtonSize.LG}
            onClick={closeModalTrainingNew}
            isDisabled={isSubmitting}
          />

          <Button
            variant={ButtonVariant.DEFAULT}
            icon={<ArrowUp />}
            label={isSubmitting ? 'Training…' : 'Start Training'}
            tooltipPosition="left"
            type="submit"
            size={ButtonSize.LG}
            isLoading={isSubmitting}
            isDisabled={
              isSubmitting || !form.formState.isValid || files.length < 10
            }
          />
        </ModalActions>
      </Form>
    </Modal>
  );
}
