import { matchesDefaultVoice } from '@helpers/voice/default-voice-ref.helper';
import { isSharedVoice } from '@helpers/voice/voice-brand.helper';
import { logger } from '@services/core/logger.service';
import type { VoiceLibraryRowItemProps } from '@/features/library/props/voice-library-row-item.props';
import VoiceCatalogRow from './voice-catalog-row';

export default function VoiceLibraryRowItem({
  brandDefaultContext,
  isSharing,
  isVoiceRemovable,
  onDeleteVoice,
  onSaveBrandDefault,
  onSaveOrganizationDefault,
  onShareVoice,
  orgDefaultContext,
  savingDefault,
  selectedBrandLabel,
  voice,
}: VoiceLibraryRowItemProps) {
  const isOrgDefault = matchesDefaultVoice(orgDefaultContext, voice);
  const isBrandDefault = matchesDefaultVoice(brandDefaultContext, voice);

  return (
    <VoiceCatalogRow
      isBrandDefault={isBrandDefault}
      isOrgDefault={isOrgDefault}
      isSavingBrandDefault={savingDefault === 'brand'}
      isSavingOrgDefault={savingDefault === 'org'}
      isSharing={isSharing}
      onDelete={
        isVoiceRemovable(voice)
          ? () => {
              onDeleteVoice(voice).catch((error) => {
                logger.error('Failed to delete voice', error);
              });
            }
          : null
      }
      onSaveBrandDefault={
        onSaveBrandDefault
          ? () => {
              onSaveBrandDefault(voice).catch((error) => {
                logger.error('Failed to save brand default voice', error);
              });
            }
          : null
      }
      onSaveOrganizationDefault={() => {
        onSaveOrganizationDefault(voice).catch((error) => {
          logger.error('Failed to save organization default voice', error);
        });
      }}
      onShare={
        onShareVoice &&
        voice.voiceSource === 'imported' &&
        !isSharedVoice(voice)
          ? () => {
              onShareVoice(voice).catch((error) => {
                logger.error('Failed to share voice', error);
              });
            }
          : null
      }
      selectedBrandLabel={selectedBrandLabel}
      voice={voice}
    />
  );
}
