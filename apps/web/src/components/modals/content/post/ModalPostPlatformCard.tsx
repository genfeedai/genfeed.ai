'use client';

import {
  ButtonSize,
  ButtonVariant,
  PostVisibility,
} from '@genfeedai/contracts';
import type { IPostPlatformConfig } from '@genfeedai/contracts/interfaces';
import { cn } from '@genfeedai/helpers';
import { formatNumberWithCommas } from '@genfeedai/helpers/formatting/format/format.helper';
import { toDateTimeLocalInput } from '@genfeedai/helpers/formatting/timezone/timezone.helper';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import FormControl from '@ui/primitives/field';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import { SelectField } from '@ui/primitives/select';
import { Textarea } from '@ui/primitives/textarea';
import { Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import ModalPostPlatformInstagram from './ModalPostPlatformInstagram';
import ModalPostPlatformTitleField from './ModalPostPlatformTitleField';
import { platformColors, platformIcons } from './platform-map.constants';

type Props = {
  config: IPostPlatformConfig;
  isLoading: boolean;
  isEnabled: boolean;
  isTwitter: boolean;
  isYoutube: boolean;
  isInstagram: boolean;
  currentLength: number;
  charLimit: number;
  globalLabel: string | undefined;
  globalDescription: string | undefined;
  generatingTitleFor: string | null;
  generatingDescFor: string | null;
  updatePlatformConfig: (
    credentialId: string,
    updates: Partial<IPostPlatformConfig>,
  ) => void;
  getMinDateTime: () => Date;
  scheduleTimezone: string;
  handleGenerateContent: (
    credentialId: string,
    platform: string,
    field: 'title' | 'description',
  ) => void;
};

export default function ModalPostPlatformCard({
  config,
  isLoading,
  isEnabled,
  isTwitter,
  isYoutube,
  isInstagram,
  currentLength,
  charLimit,
  globalLabel,
  globalDescription,
  generatingTitleFor,
  generatingDescFor,
  updatePlatformConfig,
  getMinDateTime,
  scheduleTimezone,
  handleGenerateContent,
}: Props) {
  const translate = useTranslations('ui.modalPostFields');

  const Icon = platformIcons[config.platform];
  const color = platformColors[config.platform];
  const hasCredential = !!config.credentialId;
  const isCredentialValid = config.isCredentialValid !== false;
  const isGeneratingDesc = generatingDescFor === config.credentialId;

  return (
    <div
      className={`bg-card shadow-border p-4 space-y-3 ${
        isEnabled ? '' : 'bg-muted/20'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {Icon && (
            <Icon
              className={`size-4 ${
                hasCredential ? color : 'text-muted-foreground'
              }`}
            />
          )}
          {hasCredential && (
            <span className="text-xs text-foreground/60">@{config.handle}</span>
          )}
        </div>
        {!hasCredential && (
          <span className="text-xs text-warning">
            {translate('connectAccountToEnable')}
          </span>
        )}
        {hasCredential && !isCredentialValid && (
          <span className="text-xs text-warning">
            {translate('reconnectAccountToPublish')}
          </span>
        )}
      </div>

      {isYoutube && (
        <FormControl label={translate('youtubeVisibility')}>
          <SelectField
            name={`youtubeStatus-${config.credentialId || config.platform}`}
            value={config.visibility}
            onChange={(event) => {
              if (!isEnabled) {
                return;
              }

              updatePlatformConfig(config.credentialId, {
                visibility: event.target.value as PostVisibility,
              });
            }}
            isDisabled={!isEnabled || isLoading}
          >
            <option value={PostVisibility.PUBLIC}>{translate('public')}</option>
            <option value={PostVisibility.PRIVATE}>
              {translate('private')}
            </option>
            <option value={PostVisibility.UNLISTED}>
              {translate('unlisted')}
            </option>
          </SelectField>
        </FormControl>
      )}

      {isInstagram && (
        <ModalPostPlatformInstagram
          config={config}
          isEnabled={isEnabled}
          isLoading={isLoading}
          updatePlatformConfig={updatePlatformConfig}
        />
      )}

      {!isTwitter && (
        <ModalPostPlatformTitleField
          config={config}
          isEnabled={isEnabled}
          isLoading={isLoading}
          globalLabel={globalLabel}
          generatingTitleFor={generatingTitleFor}
          updatePlatformConfig={updatePlatformConfig}
          handleGenerateContent={handleGenerateContent}
        />
      )}

      <div>
        <div className="flex items-center justify-between mb-1">
          <Label
            htmlFor={`platform-description-${config.credentialId || config.platform}`}
          >
            {isTwitter ? 'Tweet' : 'Description'}
          </Label>
          <Button
            variant={ButtonVariant.GHOST}
            size={ButtonSize.XS}
            onClick={() =>
              handleGenerateContent(
                config.credentialId,
                config.platform,
                'description',
              )
            }
            isDisabled={!isEnabled || isLoading || isGeneratingDesc}
            isLoading={isGeneratingDesc}
            icon={<Sparkles className="size-3.5" />}
            label={isGeneratingDesc ? 'Generating…' : 'Generate'}
          />
        </div>

        <Textarea
          id={`platform-description-${config.credentialId || config.platform}`}
          className={isTwitter ? 'h-20' : 'h-24'}
          value={config.description}
          onChange={(event) => {
            if (!isEnabled) {
              return;
            }

            updatePlatformConfig(config.credentialId, {
              description: event.target.value,
            });
          }}
          placeholder={
            isTwitter
              ? "What's happening?"
              : globalDescription || 'Enter description'
          }
          disabled={!isEnabled || isLoading}
        />

        <p
          className={cn(
            'text-xs mt-1',
            currentLength > charLimit
              ? 'text-destructive'
              : 'text-foreground/70',
          )}
        >
          {translate('characterCount', {
            count: formatNumberWithCommas(currentLength),
            limit: formatNumberWithCommas(charLimit),
          })}
        </p>
      </div>

      <Checkbox
        name={`override-${config.platform}`}
        label={translate('overrideScheduleTime')}
        className="checkbox-xs"
        isChecked={config.overrideSchedule}
        onChange={(event) => {
          if (!isEnabled) {
            return;
          }

          updatePlatformConfig(config.credentialId, {
            customScheduledDate: event.target.checked
              ? config.customScheduledDate
              : '',
            overrideSchedule: event.target.checked,
          });
        }}
        isDisabled={!isEnabled || isLoading}
      />

      {config.overrideSchedule && (
        <Input
          type="datetime-local"
          value={config.customScheduledDate}
          onChange={(event) => {
            if (!isEnabled) {
              return;
            }

            updatePlatformConfig(config.credentialId, {
              customScheduledDate: event.target.value,
            });
          }}
          min={toDateTimeLocalInput(getMinDateTime(), scheduleTimezone)}
          disabled={!isEnabled || isLoading}
        />
      )}
    </div>
  );
}
