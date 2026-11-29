'use client';

import { authClient } from '@genfeedai/auth-client';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { Input } from '@ui/primitives/input';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { SettingsProfileNameFieldProps } from '@/features/settings/props/settings-profile-name-field.props';

const NAME_MAX_LENGTH = 80;

/** The account name, saved on Enter or when the field loses focus. */
export default function SettingsProfileNameField({
  id,
  name,
}: SettingsProfileNameFieldProps) {
  const translate = useTranslations('common.settings.profile.fields');
  const [draft, setDraft] = useState(name);
  const [isSaving, setIsSaving] = useState(false);

  async function save(): Promise<void> {
    const next = draft.trim();
    if (isSaving || next === name) {
      return;
    }
    const notifications = NotificationsService.getInstance();
    if (!next) {
      setDraft(name);
      notifications.error(translate('nameRequired'));
      return;
    }

    setIsSaving(true);
    try {
      const result = await authClient.updateUser({ name: next });
      if (result.error) {
        throw new Error(result.error.message ?? 'Name update rejected');
      }
      setDraft(next);
      notifications.success(translate('nameSaved'));
    } catch (error) {
      logger.error('Failed to update account name', error);
      setDraft(name);
      notifications.error(translate('nameSaveError'));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Input
      id={id}
      autoComplete="name"
      disabled={isSaving}
      maxLength={NAME_MAX_LENGTH}
      value={draft}
      onBlur={() => {
        void save();
      }}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          void save();
        }
      }}
    />
  );
}
