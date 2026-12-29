import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { ModelCategory, VoiceProvider } from '@genfeedai/contracts';
import type { GenerationChoiceType } from '@genfeedai/contracts/constants/generation-choices.constant';
import { HEYGEN_AVATAR_ENGINE_MODEL_KEYS } from '@genfeedai/contracts/constants/heygen-avatar-engines.constant';
import { canWriteText } from '@genfeedai/contracts/constants/model-helpers.constant';
import { voiceSpeechModelKeysFor } from '@genfeedai/contracts/constants/voice-speech-models.constant';
import type { IModel } from '@genfeedai/contracts/interfaces';
import { resolveOrgAllowlistedModels } from '@genfeedai/helpers/model-allowlist.helper';
import { logger } from '@genfeedai/services/core/logger.service';
import { useCallback, useRef, useState } from 'react';

const MODEL_CATEGORIES: Record<GenerationChoiceType, ModelCategory> = {
  article: ModelCategory.TEXT,
  avatar: ModelCategory.AVATAR,
  conversation: ModelCategory.TEXT,
  image: ModelCategory.IMAGE,
  post: ModelCategory.TEXT,
  video: ModelCategory.VIDEO,
  voice: ModelCategory.VOICE,
};

/** Keys a conversation can run where the category also holds others. */
const RUNNABLE_KEYS: Partial<Record<GenerationChoiceType, readonly string[]>> =
  {
    avatar: Object.values(HEYGEN_AVATAR_ENGINE_MODEL_KEYS),
    voice: voiceSpeechModelKeysFor(VoiceProvider.ELEVENLABS),
  };

type LoadedModels = { hasError: boolean; models: IModel[] | null };

export type AgentChoiceModels = {
  hasError: boolean;
  isLoading: boolean;
  models: IModel[];
};

/**
 * The models behind each type's choices, read when a control needs them. They
 * are read again on every `load`, so a newly recommended model shows up without
 * a page reload; what was there stays on screen meanwhile.
 */
export function useAgentChoiceModels({
  apiService,
}: {
  apiService: AgentApiService;
}): {
  getModels: (type: GenerationChoiceType) => AgentChoiceModels;
  load: (type: GenerationChoiceType) => void;
} {
  const { organizationId, settings, settingsLoading } = useBrand();
  const [loaded, setLoaded] = useState<Record<string, LoadedModels>>({});
  const pending = useRef(new Set<string>());

  const load = useCallback(
    (type: GenerationChoiceType) => {
      const category = MODEL_CATEGORIES[type];
      const key = `${organizationId}:${category}`;
      if (pending.current.has(key)) {
        return;
      }
      pending.current.add(key);
      setLoaded((current) => ({
        ...current,
        [key]: { hasError: false, models: current[key]?.models ?? null },
      }));
      apiService
        .getModels({ category, organizationId })
        .then((models) => {
          setLoaded((current) => ({
            ...current,
            [key]: { hasError: false, models },
          }));
        })
        .catch((error: unknown) => {
          logger.error('Failed to load the models behind the choices', {
            category,
            error,
          });
          setLoaded((current) => ({
            ...current,
            [key]: { hasError: true, models: current[key]?.models ?? null },
          }));
        })
        .finally(() => pending.current.delete(key));
    },
    [apiService, organizationId],
  );

  const getModels = useCallback(
    (type: GenerationChoiceType): AgentChoiceModels => {
      const category = MODEL_CATEGORIES[type];
      const entry = loaded[`${organizationId}:${category}`];
      if (!entry?.models) {
        return {
          hasError: entry?.hasError ?? false,
          isLoading: !entry?.hasError,
          models: [],
        };
      }
      const runnableKeys = RUNNABLE_KEYS[type];
      return {
        hasError: false,
        isLoading: Boolean(organizationId) && settingsLoading,
        models: resolveOrgAllowlistedModels(entry.models, {
          enabledModelIds: settings?.enabledModelIds,
          isSettingsReady: !settingsLoading,
          organizationId,
        }).filter(
          (model) =>
            (category !== ModelCategory.TEXT || canWriteText(model)) &&
            (!runnableKeys || runnableKeys.includes(model.key)),
        ),
      };
    },
    [loaded, organizationId, settings?.enabledModelIds, settingsLoading],
  );

  return { getModels, load };
}
