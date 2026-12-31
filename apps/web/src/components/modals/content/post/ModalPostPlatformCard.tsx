'use client';

import { PostVisibility } from '@genfeedai/contracts';
import type { IPostPlatformConfig } from '@genfeedai/contracts/interfaces';
import { toDateTimeLocalInput } from '@genfeedai/helpers/formatting/timezone/timezone.helper';
import InsetSurface from '@ui/display/inset-surface/InsetSurface';
import { Alert } from '@ui/primitives/alert';
import { Checkbox } from '@ui/primitives/checkbox';
import FormControl from '@ui/primitives/field';
import { Input } from '@ui/primitives/input';
import { InputGroup } from '@ui/primitives/input-group';
import { SelectField } from '@ui/primitives/select';
import { Textarea } from '@ui/primitives/textarea';
import YouTubeUploadDeclaration from '@ui/publisher/YouTubeUploadDeclaration';
import { resolvePlatformLabel } from '@ui-constants/platform-char-limit.constant';
import { useTranslations } from 'next-intl';
import PostCharacterUsage from '@/components/posts/character-usage/PostCharacterUsage';
import ModalPostPlatformInstagram from './ModalPostPlatformInstagram';
import ModalPostPlatformTitleField from './ModalPostPlatformTitleField';
import PostFieldAiButton from './PostFieldAiButton';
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
  /** The account has no long posts and its caption needs one. */
  isLongPostLikelyRefused: boolean;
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
  isLongPostLikelyRefused,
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
  const composerTranslate = useTranslations('ui.postComposer');

  const Icon = platformIcons[config.platform];
  const color = platformColors[config.platform];
  const hasCredential = !!config.credentialId;
  const isCredentialValid = config.isCredentialValid !== false;
  const isGeneratingDesc = generatingDescFor === config.credentialId;

  const descriptionId = `platform-description-${config.credentialId || config.platform}`;
  const characterUsageItems = [
    {
      accountLabel: hasCredential
        ? `@${config.handle}`
        : resolvePlatformLabel(config.platform),
      id: config.credentialId || config.platform,
      limit: charLimit,
      platform: config.platform,
      platformLabel: resolvePlatformLabel(config.platform),
      used: currentLength,
    },
  ];

  return (
    <InsetSurface className="space-y-3" tone={isEnabled ? 'contrast' : 'muted'}>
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
        <Alert size="sm" variant="warning">
          {translate('connectAccountToEnable')}
        </Alert>
      )}
      {hasCredential && !isCredentialValid && (
        <Alert size="sm" variant="warning">
          {translate('reconnectAccountToPublish')}
        </Alert>
      )}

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

      {isYoutube && isEnabled && (
        <YouTubeUploadDeclaration
          isDisabled={isLoading}
          madeForKids={config.isMadeForKids}
          onMadeForKidsChange={(isMadeForKids) =>
            updatePlatformConfig(config.credentialId, { isMadeForKids })
          }
        />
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

      <FormControl
        htmlFor={descriptionId}
        label={isTwitter ? 'Tweet' : 'Description'}
      >
        <InputGroup className="relative h-auto flex-col items-stretch [&>*+*]:border-l-0">
          <Textarea
            id={descriptionId}
            variant="bare"
            className={
              isTwitter ? 'h-20 px-3 py-2 pr-11' : 'h-24 px-3 py-2 pr-11'
            }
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
            disabled={!isEnabled || isLoading || isGeneratingDesc}
          />
          <PostFieldAiButton
            field="caption"
            value={config.description}
            isDisabled={!isEnabled || isLoading}
            isLoading={isGeneratingDesc}
            onClick={() =>
              handleGenerateContent(
                config.credentialId,
                config.platform,
                'description',
              )
            }
          />
        </InputGroup>
      </FormControl>

      <PostCharacterUsage items={characterUsageItems} />
      {isLongPostLikelyRefused && (
        <Alert role="status" size="sm" variant="warning">
          {composerTranslate('longPostsUnavailable')}
        </Alert>
      )}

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
    </InsetSurface>
  );
}
