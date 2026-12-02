'use client';

import { ModalEnum } from '@genfeedai/contracts';
import type { ModalGenerateIllustrationProps } from '@genfeedai/props/modals/modal.props';
import Modal from '@ui/modals/modal/Modal';
import { useTranslations } from 'next-intl';
import IllustrationActions from './IllustrationActions';
import IllustrationPreview from './IllustrationPreview';
import IllustrationPromptSection from './IllustrationPromptSection';
import { useModalGenerateIllustration } from './useModalGenerateIllustration';

export default function ModalGenerateIllustration({
  isOpen,
  openKey,
  initialPrompt = '',
  platform,
  onConfirm,
  onClose,
}: ModalGenerateIllustrationProps) {
  const translate = useTranslations('ui.modalIllustration');

  const {
    prompt,
    setPrompt,
    isGenerating,
    error,
    generatedImageId,
    generatedImageUrl,
    formatLabel,
    dimensions,
    handleGenerate,
    handleClose,
    handleConfirmImage,
    handleTryAgain,
  } = useModalGenerateIllustration({
    isOpen,
    openKey,
    initialPrompt,
    platform,
    onConfirm,
    onClose,
  });

  return (
    <Modal
      id={ModalEnum.GENERATE_ILLUSTRATION}
      title={translate('generateIllustration')}
      error={error}
      modalBoxClassName="max-w-lg"
    >
      <div className="space-y-4">
        <IllustrationPromptSection
          prompt={prompt}
          isGenerating={isGenerating}
          formatLabel={formatLabel}
          hasGeneratedImage={Boolean(generatedImageId)}
          onPromptChange={setPrompt}
          onGenerate={handleGenerate}
        />

        {generatedImageId && !isGenerating && (
          <IllustrationPreview
            generatedImageUrl={generatedImageUrl}
            dimensions={dimensions}
          />
        )}
      </div>

      <IllustrationActions
        generatedImageId={generatedImageId}
        generatedImageUrl={generatedImageUrl}
        isGenerating={isGenerating}
        onTryAgain={handleTryAgain}
        onConfirmImage={handleConfirmImage}
        onClose={handleClose}
      />
    </Modal>
  );
}
