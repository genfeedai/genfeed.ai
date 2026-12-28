'use client';

import { VoiceProvider } from '@genfeedai/contracts';
import type { AdMultiplierAccounts } from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import { AdMultiplierRunsService } from '@genfeedai/services/content/ad-multiplier-runs.service';
import { PersonasService } from '@genfeedai/services/content/personas.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { isCancelledRequest } from '@genfeedai/services/core/operation-error';
import { getVoiceName } from '@helpers/voice/voice-name.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import type { Voice } from '@models/ingredients/voice.model';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import type {
  AdMultiplierPerson,
  AdMultiplierSupplier,
  AdMultiplierVoice,
} from '@/features/ad-multiplier/props/ad-multiplier.props';
import { useVoiceCatalog } from '@/features/library/voices/hooks/use-voice-catalog';
import { readRelationshipId } from '@/features/library-remix/library-remix-reference';

const VOICE_SOURCE_NAMES: Partial<Record<string, AdMultiplierSupplier>> = {
  [VoiceProvider.ELEVENLABS]: 'ElevenLabs',
  [VoiceProvider.HEYGEN]: 'HeyGen',
};

/** The brand's characters that have a picture, each with its saved voice. */
export function useAdMultiplierPeople(brandId: string): {
  hasError: boolean;
  isLoading: boolean;
  people: AdMultiplierPerson[];
} {
  const query = useAuthedQuery({
    queryFn: async (service, signal) => {
      try {
        return await service.listAllCharacters({ brandId, signal });
      } catch (error) {
        if (!signal.aborted && !isCancelledRequest(error)) {
          logger.error('Failed to load characters for ad versions', { error });
        }
        throw error;
      }
    },
    queryKey: ['ad-multiplier-people', brandId],
    service: (token: string) => PersonasService.getInstance(token),
  });
  const people = useMemo(
    () =>
      (query.data ?? []).flatMap((character) => {
        const imageId =
          character.avatarIngredientId ?? character.referenceIngredientIds[0];
        return imageId
          ? [
              {
                imageId,
                name: character.label,
                ownVoiceId: character.voiceIngredientId ?? undefined,
              },
            ]
          : [];
      }),
    [query.data],
  );
  return { hasError: query.isError, isLoading: query.isLoading, people };
}

/**
 * A recording can change into an ElevenLabs voice or a voice cloned with
 * HeyGen, saved for this brand or for the whole organization.
 */
export function canChangeIntoVoice(voice: Voice, brandId: string): boolean {
  const voiceBrandId = readRelationshipId(voice.brand) ?? voice.brandId;
  if (voiceBrandId && voiceBrandId !== brandId) {
    return false;
  }
  return (
    (voice.provider === VoiceProvider.ELEVENLABS &&
      Boolean(voice.externalVoiceId)) ||
    (voice.provider === VoiceProvider.HEYGEN && voice.isCloned === true)
  );
}

export function useAdMultiplierVoices(brandId: string): {
  hasError: boolean;
  isLoading: boolean;
  voices: AdMultiplierVoice[];
} {
  const translate = useTranslations('ui.assetLabel');
  const { error, isLoading, voices } = useVoiceCatalog({ isActive: true });
  const options = useMemo(
    () =>
      voices
        .filter((voice) => canChangeIntoVoice(voice, brandId))
        .flatMap((voice) => {
          const source = VOICE_SOURCE_NAMES[voice.provider ?? ''];
          return source
            ? [
                {
                  gender: voice.gender,
                  id: voice.id,
                  name: getVoiceName(voice) || translate('untitledVoice'),
                  previewUrl: voice.sampleAudioUrl || undefined,
                  source,
                },
              ]
            : [];
        }),
    [brandId, translate, voices],
  );
  return { hasError: error !== null, isLoading, voices: options };
}

/**
 * Which supplier accounts can be used now. It is read again when the person
 * comes back from connecting one in another tab.
 */
export function useAdMultiplierAccounts(brandId: string): {
  accounts?: AdMultiplierAccounts;
  isLoading: boolean;
} {
  const query = useAuthedQuery({
    queryFn: (service, signal) => service.readAccounts(brandId, signal),
    queryKey: ['ad-multiplier-accounts', brandId],
    refetchOnWindowFocus: 'always',
    service: (token: string) => AdMultiplierRunsService.getInstance(token),
    staleTime: 0,
  });
  return {
    // When it cannot be read, the price still refuses a missing account.
    accounts:
      query.data ??
      (query.isError ? { hasElevenLabs: true, hasHeyGen: true } : undefined),
    isLoading: query.isLoading,
  };
}
