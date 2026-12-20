import { AUTO_SELECTION } from '@genfeedai/agent/hooks/use-agent-model-choice-label';
import { useOptionalUser } from '@genfeedai/contexts/user/user-context/user-context';
import {
  getModelMaxReferences,
  requiresFirstFrame,
} from '@genfeedai/contracts/constants';
import {
  type GenerationChoiceType,
  isGenerationChoiceId,
  type ModelChoiceSelection,
  readSavedChoice,
  toSavedChoice,
} from '@genfeedai/contracts/constants/generation-choices.constant';
import type { ISetting } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@genfeedai/hooks/auth/use-authed-service/use-authed-service';
import { User } from '@genfeedai/models/auth/user.model';
import { logger } from '@genfeedai/services/core/logger.service';
import { UsersService } from '@genfeedai/services/organization/users.service';
import { useState } from 'react';

type DefaultField =
  | 'defaultCopywritingModel'
  | 'defaultImageModel'
  | 'defaultImageToVideoModel'
  | 'defaultVideoModel'
  | 'defaultVoiceModel';

/** The saved defaults a type starts on. Articles and posts share one. */
const DEFAULT_FIELDS: Partial<
  Record<GenerationChoiceType, readonly DefaultField[]>
> = {
  article: ['defaultCopywritingModel'],
  image: ['defaultImageModel'],
  post: ['defaultCopywritingModel'],
  video: ['defaultVideoModel', 'defaultImageToVideoModel'],
  voice: ['defaultVoiceModel'],
};

/** A result covers both kinds of video; one model may only make one of them. */
function canStartOn(field: DefaultField, modelKey: string): boolean {
  if (field === 'defaultVideoModel') {
    return !requiresFirstFrame(modelKey);
  }
  return (
    field !== 'defaultImageToVideoModel' || getModelMaxReferences(modelKey) > 0
  );
}

function toDefaults(
  type: GenerationChoiceType,
  { choiceId, modelKey }: ModelChoiceSelection,
): Partial<Record<DefaultField, string>> {
  const fields = DEFAULT_FIELDS[type] ?? [];
  if (isGenerationChoiceId(type, choiceId)) {
    const value = toSavedChoice(choiceId);
    return Object.fromEntries(fields.map((field) => [field, value]));
  }
  return Object.fromEntries(
    fields
      .filter((field) => modelKey && canStartOn(field, modelKey))
      .map((field) => [field, modelKey]),
  );
}

export interface AgentDefaultChoice {
  /** The pick can become what new conversations start on. */
  canSave: boolean;
  hasError: boolean;
  /** The pick already is what new conversations start on. */
  isDefault: boolean;
  isSaving: boolean;
  onRemove: () => Promise<void>;
  onSave: () => Promise<void>;
  /** What this member saved for the type; Auto when nothing is. */
  saved: ModelChoiceSelection;
}

/** The signed-in member's own default for one type, beside a conversation's pick. */
export function useAgentDefaultChoice(
  type: GenerationChoiceType,
  selection: ModelChoiceSelection,
): AgentDefaultChoice {
  const userContext = useOptionalUser();
  const currentUser = userContext?.currentUser ?? null;
  const settings = currentUser?.settings;
  const getUsersService = useAuthedService((token: string) =>
    UsersService.getInstance(token),
  );
  const [isSaving, setIsSaving] = useState(false);
  const [failedType, setFailedType] = useState<GenerationChoiceType | null>(
    null,
  );

  const fields = DEFAULT_FIELDS[type] ?? [];
  const savedValue = fields[0] ? (settings?.[fields[0]] ?? '') : '';
  const savedChoiceId = readSavedChoice(type, savedValue);
  const defaults = Object.entries(toDefaults(type, selection));
  const isDefault =
    defaults.length > 0 &&
    defaults.every(
      ([field, value]) => settings?.[field as DefaultField] === value,
    );

  const save = async (patch: Partial<ISetting>) => {
    if (!currentUser) {
      return;
    }
    setIsSaving(true);
    setFailedType(null);
    try {
      const service = await getUsersService();
      await service.patchSettings(currentUser.id, patch);
      userContext?.mutateUser(
        new User({
          ...currentUser,
          settings: { ...(currentUser.settings ?? {}), ...patch },
        }),
      );
    } catch (error) {
      logger.error('Failed to save the default result', error);
      setFailedType(type);
    } finally {
      setIsSaving(false);
    }
  };

  return {
    canSave: currentUser !== null && defaults.length > 0 && !isDefault,
    hasError: failedType === type,
    isDefault,
    isSaving,
    onRemove: () =>
      save(Object.fromEntries(fields.map((field) => [field, null]))),
    onSave: () => save(Object.fromEntries(defaults)),
    saved: savedChoiceId
      ? { choiceId: savedChoiceId, modelKey: '' }
      : { ...AUTO_SELECTION, modelKey: savedValue },
  };
}
