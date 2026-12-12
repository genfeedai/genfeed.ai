import { ButtonVariant, ModalEnum } from '@genfeedai/contracts';
import type { ModalPostBatchProps } from '@genfeedai/props/modals/modal.props';
import ModalFormErrors from '@ui/modals/form-errors/ModalFormErrors';
import Modal from '@ui/modals/modal/Modal';
import { EmptyState } from '@ui/primitives/empty-state';
import { Form } from '@ui/primitives/form';
import { useTranslations } from 'next-intl';
import ModalPostFooter from '@/components/modals/content/post/ModalPostFooter';
import ModalPostPlatformsTab from '@/components/modals/content/post/ModalPostPlatformsTab';
import ModalPostSetupTab from '@/components/modals/content/post/ModalPostSetupTab';
import ModalPostBatchIngredientPreview from './ModalPostBatchIngredientPreview';
import ModalPostBatchResultsView from './ModalPostBatchResultsView';
import { useModalPostBatch } from './useModalPostBatch';

/**
 * Library > Schedule. One screen: the asset, its shared title, caption and
 * time on the left; the channels it goes to (or a preview of each) on the
 * right; one line of what will happen and Schedule in the footer. The body is
 * the dialog's only scroll region.
 */
export default function ModalPostBatch(props: ModalPostBatchProps) {
  const { ingredient, credentials } = props;
  const translate = useTranslations('ui.postBatch');
  const empty = useTranslations('ui.modalPostBatchEmpty');

  const {
    form,
    formRef,
    onSubmit,
    isSubmitting,
    view,
    platformConfigs,
    applyEnabledCredentialIds,
    togglePlatform,
    updatePlatformConfig,
    globalScheduledDate,
    setGlobalScheduledDate,
    getMinDateTime,
    scheduleTimezone,
    settings,
    activeIngredients,
    isFormValid,
    error,
    setError,
    closeModalPost,
    connectChannel,
    isConnecting,
    platformStatuses,
  } = useModalPostBatch(props);

  const enabledChannelCount = platformConfigs.filter(
    (config) =>
      config.enabled &&
      config.credentialId.trim().length > 0 &&
      config.isCredentialValid !== false,
  ).length;

  return (
    <Modal
      id={ModalEnum.POST_BATCH}
      error={error}
      onClose={() => setError(null)}
      title={
        ingredient && view === 'results'
          ? translate('results.title')
          : translate('title')
      }
      size="xl"
      isBodyScrollable={false}
    >
      <div className="flex min-h-0 flex-1 flex-col">
        {!ingredient ? (
          <EmptyState
            action={{
              label: empty('close'),
              onClick: closeModalPost,
              variant: ButtonVariant.SECONDARY,
            }}
            description={empty('pleaseSelectContentToPublish')}
            title={empty('noContentSelected')}
          />
        ) : view === 'results' ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <ModalPostBatchResultsView
              platformStatuses={platformStatuses}
              onClose={closeModalPost}
            />
          </div>
        ) : (
          <Form
            className="flex min-h-0 flex-1 flex-col"
            ref={formRef}
            onSubmit={(event) => event.preventDefault()}
          >
            <ModalFormErrors errors={form.formState.errors} />

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <div className="grid gap-4 p-1 md:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
                <div className="flex min-w-0 flex-col gap-4">
                  <ModalPostBatchIngredientPreview ingredient={ingredient} />
                  <ModalPostSetupTab
                    form={form}
                    platformConfigs={platformConfigs}
                    globalScheduledDate={globalScheduledDate}
                    setGlobalScheduledDate={setGlobalScheduledDate}
                    settings={settings}
                    ingredient={ingredient}
                    isLoading={isSubmitting}
                    getMinDateTime={getMinDateTime}
                  />
                </div>

                <section
                  aria-label={translate('panel.label')}
                  className="min-w-0 self-start"
                >
                  <ModalPostPlatformsTab
                    credentials={credentials ?? []}
                    applyEnabledCredentialIds={applyEnabledCredentialIds}
                    form={form}
                    ingredients={activeIngredients}
                    platformConfigs={platformConfigs}
                    isLoading={isSubmitting}
                    ingredient={ingredient}
                    togglePlatform={togglePlatform}
                    updatePlatformConfig={updatePlatformConfig}
                    getMinDateTime={getMinDateTime}
                    scheduleTimezone={scheduleTimezone}
                    onConnect={connectChannel}
                    isConnecting={isConnecting}
                  />
                </section>
              </div>
            </div>

            <ModalPostFooter
              isLoading={isSubmitting}
              channelCount={enabledChannelCount}
              scheduledDate={globalScheduledDate}
              scheduleTimezone={scheduleTimezone}
              onSchedule={() => onSubmit({ preventDefault: () => undefined })}
              onClose={closeModalPost}
              isFormValid={isFormValid}
            />
          </Form>
        )}
      </div>
    </Modal>
  );
}
