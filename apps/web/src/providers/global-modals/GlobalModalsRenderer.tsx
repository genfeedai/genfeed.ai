'use client';

import type {
  GlobalModalRenderer,
  GlobalModalsProviderProps,
} from '@genfeedai/props/modals/global-modals.props';
import { DialogWindowBridge } from '@ui/primitives/dialog';
import {
  LazyModalBrandCreate,
  LazyModalConfirm,
  LazyModalExport,
  LazyModalGallery,
  LazyModalGenerateIllustration,
  LazyModalPostBatch,
  LazyModalPostRemix,
  LazyModalPostRepurpose,
  LazyModalPostTranslate,
  LazyModalPrompt,
  LazyModalUpload,
} from '@/components/lazy/modal/LazyModal';
import { ModalUpgradePrompt } from '@/components/modals';
import type { useGlobalModalsState } from './useGlobalModalsState';

type GlobalModalsRendererProps = ReturnType<typeof useGlobalModalsState> &
  Pick<GlobalModalsProviderProps, 'renderModal'>;

const renderUnwrappedModal: GlobalModalRenderer = (_kind, children) => children;

export default function GlobalModalsRenderer({
  renderModal = renderUnwrappedModal,
  brandCreateData,
  brandCreateTrigger,
  closeBrandCreateModal,
  closePublishModal,
  closeConfirm,
  closeExport,
  closeGallery,
  closeGenerateIllustration,
  closePostRemixModal,
  closePostRepurposeModal,
  closePostTranslateModal,
  closePromptModal,
  closeUpload,
  credentials,
  currentConfirm,
  exportConfig,
  galleryConfig,
  generateIllustrationConfig,
  generateIllustrationTrigger,
  handleBrandCreateConfirm,
  openTrigger,
  postRemixData,
  postRemixTrigger,
  postRepurposeData,
  postTranslateData,
  postRepurposeTrigger,
  postTranslateTrigger,
  promptConfig,
  publishIngredient,
  publishIngredients,
  settings,
  uploadConfig,
  uploadTrigger,
}: GlobalModalsRendererProps) {
  return (
    <DialogWindowBridge>
      {/* Mounted only while open, like the other modals: rendering it closed
          still downloads its chunk on every protected page. */}
      {publishIngredients.length > 0 &&
        renderModal(
          'postBatch',
          <LazyModalPostBatch
            key={openTrigger}
            ingredient={publishIngredient || undefined}
            ingredients={
              publishIngredients.length > 1 ? publishIngredients : undefined
            }
            credentials={credentials}
            onConfirm={closePublishModal}
            isOpen
            openKey={openTrigger}
          />,
        )}

      {currentConfirm &&
        renderModal(
          'confirm',
          <LazyModalConfirm
            key={currentConfirm.id}
            label={currentConfirm.label}
            message={currentConfirm.message}
            confirmLabel={currentConfirm.confirmLabel}
            cancelLabel={currentConfirm.cancelLabel}
            isError={currentConfirm.isError}
            isOpen={Boolean(currentConfirm)}
            openKey={currentConfirm.id}
            onClose={() => {
              currentConfirm.onClose?.();
              closeConfirm();
            }}
            onConfirm={async () => {
              await currentConfirm.onConfirm();
              closeConfirm();
            }}
          >
            {currentConfirm.children}
          </LazyModalConfirm>,
        )}

      {uploadConfig &&
        renderModal(
          'upload',
          <LazyModalUpload
            key={uploadTrigger}
            isOpen={Boolean(uploadConfig)}
            openKey={uploadTrigger}
            category={uploadConfig.category}
            parentId={uploadConfig.parentId}
            parentModel={uploadConfig.parentModel}
            kitSlot={uploadConfig.kitSlot}
            width={uploadConfig.width}
            height={uploadConfig.height}
            isResizeEnabled={uploadConfig.isResizeEnabled}
            isMultiple={uploadConfig.isMultiple}
            maxFiles={uploadConfig.maxFiles}
            initialFiles={uploadConfig.initialFiles}
            autoSubmit={uploadConfig.autoSubmit}
            onComplete={(ingredients) => {
              uploadConfig.onComplete?.(ingredients);
              closeUpload();
            }}
          />,
        )}

      {galleryConfig &&
        renderModal(
          'gallery',
          <LazyModalGallery
            isOpen={galleryConfig.isOpen}
            category={galleryConfig.category}
            title={galleryConfig.title}
            selectedId={galleryConfig.selectedId}
            format={galleryConfig.format}
            isNoneAllowed={galleryConfig.isNoneAllowed}
            maxSelectableItems={galleryConfig.maxSelectableItems}
            accountReference={galleryConfig.accountReference}
            onSelectAccountReference={galleryConfig.onSelectAccountReference}
            selectedReferences={galleryConfig.selectedReferences}
            onClose={closeGallery}
            onSelect={(items) => {
              galleryConfig.onSelect(items);
              closeGallery();
            }}
          />,
        )}

      {exportConfig &&
        renderModal(
          'export',
          <LazyModalExport
            isOpen={Boolean(exportConfig)}
            onExport={(format, fields) => {
              exportConfig.onExport(format, fields);
              closeExport();
            }}
          />,
        )}

      {promptConfig &&
        renderModal(
          'prompt',
          <LazyModalPrompt
            isOpen={Boolean(promptConfig)}
            originalPrompt={promptConfig.originalPrompt}
            enhancedPrompt={promptConfig.enhancedPrompt}
            style={promptConfig.style}
            mood={promptConfig.mood}
            camera={promptConfig.camera}
            onUsePrompt={(promptData) => {
              promptConfig.onConfirm(promptData.text);
              closePromptModal();
            }}
          />,
        )}

      {brandCreateData &&
        renderModal(
          'brand',
          <LazyModalBrandCreate
            key={brandCreateTrigger}
            isOpen={Boolean(brandCreateData)}
            openKey={brandCreateTrigger}
            onConfirm={handleBrandCreateConfirm}
            onClose={closeBrandCreateModal}
          />,
        )}

      {generateIllustrationConfig &&
        renderModal(
          'illustration',
          <LazyModalGenerateIllustration
            key={generateIllustrationTrigger}
            isOpen={Boolean(generateIllustrationConfig)}
            openKey={generateIllustrationTrigger}
            postId={generateIllustrationConfig.postId}
            initialPrompt={generateIllustrationConfig.initialPrompt}
            platform={generateIllustrationConfig.platform}
            onConfirm={(imageId) => {
              generateIllustrationConfig.onConfirm(imageId);
              closeGenerateIllustration();
            }}
            onClose={closeGenerateIllustration}
          />,
        )}

      <ModalUpgradePrompt currentTier={settings?.subscriptionTier} />
      <ModalUpgradePrompt reason="credits" />
      <ModalUpgradePrompt reason="publishing" />

      {postRemixData &&
        renderModal(
          'postRemix',
          <LazyModalPostRemix
            key={postRemixTrigger}
            isOpen={Boolean(postRemixData)}
            openKey={postRemixTrigger}
            post={postRemixData.post}
            onSubmit={async (description, label) => {
              await postRemixData.onSubmit(description, label);
              closePostRemixModal();
            }}
            onClose={closePostRemixModal}
          />,
        )}

      {postRepurposeData &&
        renderModal(
          'postRepurpose',
          <LazyModalPostRepurpose
            key={postRepurposeTrigger}
            isOpen={Boolean(postRepurposeData)}
            openKey={postRepurposeTrigger}
            source={postRepurposeData.source}
            onSubmit={async (platform, mode) => {
              await postRepurposeData.onSubmit(platform, mode);
              closePostRepurposeModal();
            }}
            onClose={closePostRepurposeModal}
          />,
        )}

      {postTranslateData &&
        renderModal(
          'postTranslate',
          <LazyModalPostTranslate
            key={postTranslateTrigger}
            isOpen={Boolean(postTranslateData)}
            openKey={postTranslateTrigger}
            source={postTranslateData.source}
            onSubmit={async (languages) => {
              await postTranslateData.onSubmit(languages);
              closePostTranslateModal();
            }}
            onClose={closePostTranslateModal}
          />,
        )}
    </DialogWindowBridge>
  );
}
