'use client';

import { CampaignPlatform, CampaignType } from '@genfeedai/contracts';
import type { ConnectedAccountData } from '@genfeedai/props/ui/display/connected-account.props';
import {
  fromDateTimeLocalInput,
  TIMEZONES,
  toDateTimeLocalInput,
} from '@helpers/formatting/timezone/timezone.helper';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import DateTimePicker from '@ui/primitives/date-time-picker';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Textarea } from '@ui/primitives/textarea';
import { useTranslations } from 'next-intl';

interface Credential extends ConnectedAccountData {
  id: string;
}

interface OutreachCampaignWizardStep2Props {
  campaignType: CampaignType;
  credential: string;
  description: string;
  filteredCredentials: Credential[];
  hashtags: string;
  keywords: string;
  label: string;
  platform: CampaignPlatform;
  subreddits: string;
  onCredentialChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onHashtagsChange: (value: string) => void;
  onKeywordsChange: (value: string) => void;
  onLabelChange: (value: string) => void;
  onScheduledLocalDateTimeChange: (value: string) => void;
  onSubredditsChange: (value: string) => void;
  onTimezoneChange: (value: string) => void;
  scheduledLocalDateTime: string;
  timezone: string;
}

export default function OutreachCampaignWizardStep2({
  campaignType,
  credential,
  description,
  filteredCredentials,
  hashtags,
  keywords,
  label,
  platform,
  subreddits,
  onCredentialChange,
  onDescriptionChange,
  onHashtagsChange,
  onKeywordsChange,
  onLabelChange,
  onScheduledLocalDateTimeChange,
  onSubredditsChange,
  onTimezoneChange,
  scheduledLocalDateTime,
  timezone,
}: OutreachCampaignWizardStep2Props) {
  const translateText = useTranslations('pages.outreachCampaign.wizard');

  const translate = useTranslations('common.outreachCampaign');
  const timezoneOptions = TIMEZONES.some((zone) => zone.value === timezone)
    ? TIMEZONES
    : [{ label: timezone, offset: 0, value: timezone }, ...TIMEZONES];

  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <Label htmlFor="campaign-wizard-name" className="text-foreground">
          {translate('campaignName')}
        </Label>
        <Input
          id="campaign-wizard-name"
          placeholder={translateText('eGProductLaunchQ1')}
          value={label}
          onChange={(e) => onLabelChange(e.target.value)}
          required
        />
      </div>

      <div className="space-y-1.5">
        <Label
          htmlFor="campaign-wizard-description"
          className="text-sm font-medium text-foreground"
        >
          {translate('description')}
        </Label>
        <Textarea
          id="campaign-wizard-description"
          placeholder={translate('descriptionPlaceholder')}
          value={description}
          onChange={(e) => onDescriptionChange(e.target.value)}
          rows={3}
        />
      </div>

      <div className="space-y-1.5">
        <Label className="text-foreground" htmlFor="campaign-wizard-credential">
          {translate('credential')}
        </Label>
        <Select value={credential} onValueChange={onCredentialChange} required>
          <SelectTrigger id="campaign-wizard-credential">
            <SelectValue placeholder={translateText('selectACredential')} />
          </SelectTrigger>
          <SelectContent>
            {filteredCredentials.map((cred) => (
              <SelectItem key={cred.id} value={cred.id}>
                <ConnectedAccount account={cred} size="xs" />
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {campaignType === CampaignType.SCHEDULED_BLAST && (
        <>
          <div className="space-y-1.5">
            <DateTimePicker
              helpText={translate('scheduleHelp')}
              isRequired
              label={translate('deliveryTime')}
              minDate={new Date()}
              timezone={timezone}
              value={
                fromDateTimeLocalInput(scheduledLocalDateTime, timezone) ??
                undefined
              }
              onChange={(date) =>
                onScheduledLocalDateTimeChange(
                  date ? toDateTimeLocalInput(date, timezone) : '',
                )
              }
            />
          </div>

          <div className="space-y-1.5">
            <Label
              className="text-sm font-medium text-foreground"
              htmlFor="campaign-wizard-timezone"
            >
              {translate('timezone')}
            </Label>
            <Select required value={timezone} onValueChange={onTimezoneChange}>
              <SelectTrigger id="campaign-wizard-timezone">
                <SelectValue placeholder={translate('timezone')} />
              </SelectTrigger>
              <SelectContent>
                {timezoneOptions.map((zone) => (
                  <SelectItem key={zone.value} value={zone.value}>
                    {zone.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </>
      )}

      {campaignType === CampaignType.DISCOVERY && (
        <>
          <div className="space-y-1.5">
            <Label
              htmlFor="campaign-wizard-keywords"
              className="text-foreground"
            >
              {translate('keywords')}
            </Label>
            <Input
              id="campaign-wizard-keywords"
              placeholder={translateText('startupSaasTech')}
              value={keywords}
              onChange={(e) => onKeywordsChange(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label
              htmlFor="campaign-wizard-hashtags"
              className="text-foreground"
            >
              {translate('hashtags')}
            </Label>
            <Input
              id="campaign-wizard-hashtags"
              placeholder={translateText('buildinpublicStartup')}
              value={hashtags}
              onChange={(e) => onHashtagsChange(e.target.value)}
            />
          </div>

          {platform === CampaignPlatform.REDDIT && (
            <div className="space-y-1.5">
              <Label
                htmlFor="campaign-wizard-subreddits"
                className="text-foreground"
              >
                {translate('subreddits')}
              </Label>
              <Input
                id="campaign-wizard-subreddits"
                placeholder={translateText('entrepreneurStartups')}
                value={subreddits}
                onChange={(e) => onSubredditsChange(e.target.value)}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}
