'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { IngredientStatus } from '@genfeedai/contracts';
import type { IAvatar } from '@genfeedai/contracts/interfaces';
import { isVoiceOfBrand } from '@helpers/voice/voice-brand.helper';
import { getVoiceName } from '@helpers/voice/voice-name.helper';
import type { Voice } from '@models/ingredients/voice.model';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { getIngredientDisplayLabel } from '@utils/media/ingredient-type.util';
import { useTranslations } from 'next-intl';
import { type ReactElement, useMemo } from 'react';
import { useVoiceCatalog } from '@/features/library/voices/hooks/use-voice-catalog';
import { useAvatarImages } from '@/hooks/data/ingredients/use-avatar-images/use-avatar-images';

const GENERATION_READY_IDENTITY_STATUSES = [
  IngredientStatus.GENERATED,
  IngredientStatus.UPLOADED,
  IngredientStatus.VALIDATED,
] as const;
const GENERATION_READY_IDENTITY_STATUS_SET = new Set<string>(
  GENERATION_READY_IDENTITY_STATUSES,
);

function isGenerationReadyAvatar(avatar: IAvatar): boolean {
  return GENERATION_READY_IDENTITY_STATUS_SET.has(String(avatar.status));
}

function isGenerationReadyVoice(voice: Voice): boolean {
  return (
    GENERATION_READY_IDENTITY_STATUS_SET.has(String(voice.status)) &&
    Boolean(
      voice.isCloned ||
        voice.externalVoiceId?.trim() ||
        voice.sampleAudioUrl?.trim(),
    )
  );
}

type AvatarIdentityFieldsProps = {
  avatarAssetId: string;
  onAvatarAssetIdChange: (avatarAssetId: string) => void;
  onSpeechVoiceIdChange: (speechVoiceId: string) => void;
  speechVoiceId: string;
};

export default function AvatarIdentityFields({
  avatarAssetId,
  onAvatarAssetIdChange,
  onSpeechVoiceIdChange,
  speechVoiceId,
}: AvatarIdentityFieldsProps): ReactElement {
  const translate = useTranslations('pages.remixBrief');
  const translateAsset = useTranslations('ui.assetLabel');
  const { brandId, organizationId } = useBrand();
  const { avatars, isLoading: isLoadingAvatars } =
    useAvatarImages(organizationId);
  const { isLoading: isLoadingVoices, voices } = useVoiceCatalog({
    isActive: true,
    status: [...GENERATION_READY_IDENTITY_STATUSES],
  });
  const readyAvatars = useMemo(
    () =>
      avatars.filter(
        (avatar) =>
          isGenerationReadyAvatar(avatar) && avatar.brandId === brandId,
      ),
    [avatars, brandId],
  );
  const readyVoices = useMemo(
    () =>
      voices.filter(
        (voice) =>
          isGenerationReadyVoice(voice) && isVoiceOfBrand(voice, brandId),
      ),
    [brandId, voices],
  );

  return (
    <div className="grid grid-cols-1 gap-3">
      <Select
        disabled={isLoadingAvatars}
        onValueChange={(value) =>
          onAvatarAssetIdChange(value === 'none' ? '' : value)
        }
        value={avatarAssetId || 'none'}
      >
        <SelectTrigger aria-label={translate('identity.avatarLabel')}>
          <SelectValue
            placeholder={
              isLoadingAvatars
                ? 'Loading avatars…'
                : translate('identity.chooseAvatar')
            }
          />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">
            {translate('identity.chooseAvatar')}
          </SelectItem>
          {readyAvatars.map((avatar) => (
            <SelectItem key={avatar.id} value={avatar.id}>
              {getIngredientDisplayLabel(avatar) || translateAsset('untitled')}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        disabled={isLoadingVoices}
        onValueChange={(value) =>
          onSpeechVoiceIdChange(value === 'none' ? '' : value)
        }
        value={speechVoiceId || 'none'}
      >
        <SelectTrigger aria-label={translate('identity.voiceLabel')}>
          <SelectValue
            placeholder={
              isLoadingVoices
                ? 'Loading voices…'
                : translate('identity.chooseVoice')
            }
          />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">
            {translate('identity.chooseVoice')}
          </SelectItem>
          {readyVoices.map((voice) => (
            <SelectItem key={voice.id} value={voice.id}>
              {getVoiceName(voice) || translateAsset('untitledVoice')}
              {voice.provider ? ` (${voice.provider})` : ''}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
