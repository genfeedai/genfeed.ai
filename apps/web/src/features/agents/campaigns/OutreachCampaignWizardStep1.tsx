'use client';

import { CampaignPlatform, CampaignType } from '@genfeedai/contracts';
import {
  evaluateOutreachCapability,
  isOutreachPairExecutable,
} from '@genfeedai/contracts/api-types/contracts/outreach-capabilities.contract';
import {
  InstagramIcon,
  RedditIcon,
  XTwitterIcon,
} from '@genfeedai/helpers/ui/icons/brands';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

const platformOptions = [
  {
    icon: <XTwitterIcon className="size-6 shrink-0" />,
    label: 'Twitter / X',
    value: CampaignPlatform.TWITTER,
  },
  {
    icon: <RedditIcon className="size-6 shrink-0" />,
    label: 'Reddit',
    value: CampaignPlatform.REDDIT,
  },
  {
    icon: <InstagramIcon className="size-6 shrink-0 text-platform-instagram" />,
    label: 'Instagram',
    value: CampaignPlatform.INSTAGRAM,
  },
];

const typeOptions = [
  {
    descriptionKey: 'typeManualDescription',
    labelKey: 'typeManual',
    value: CampaignType.MANUAL,
  },
  {
    descriptionKey: 'typeDiscoveryDescription',
    labelKey: 'typeDiscovery',
    value: CampaignType.DISCOVERY,
  },
  {
    descriptionKey: 'typeScheduledBlastDescription',
    labelKey: 'typeScheduledBlast',
    value: CampaignType.SCHEDULED_BLAST,
  },
  {
    descriptionKey: 'typeDmOutreachDescription',
    labelKey: 'typeDmOutreach',
    value: CampaignType.DM_OUTREACH,
  },
];

type Props = {
  platform: CampaignPlatform;
  campaignType: CampaignType;
  onPlatformChange: (value: CampaignPlatform) => void;
  onTypeChange: (value: CampaignType) => void;
};

export default function OutreachCampaignWizardStep1({
  platform,
  campaignType,
  onPlatformChange,
  onTypeChange,
}: Props) {
  const translateText = useTranslations('pages.outreachCampaign.wizard');

  const selectionLabels = useTranslations('ui.selectionGroups');
  const translate = useTranslations('pages.outreachCampaign');

  return (
    <div className="space-y-6">
      <div>
        <p className="mb-2 text-sm font-medium">{translateText('platform')}</p>
        <OptionTileGroup
          ariaLabel={selectionLabels('platform')}
          columns={2}
          onValueChange={onPlatformChange}
          value={platform}
        >
          {platformOptions.map((option) => (
            <OutreachCapabilityOption
              campaignType={campaignType}
              icon={option.icon}
              key={option.value}
              label={option.label}
              platform={option.value}
              value={option.value}
            />
          ))}
        </OptionTileGroup>
      </div>

      <div>
        <p className="mb-2 text-sm font-medium">{translate('sequenceType')}</p>
        <OptionTileGroup
          ariaLabel={translate('sequenceType')}
          columns={1}
          onValueChange={onTypeChange}
          value={campaignType}
        >
          {typeOptions.map((option) => (
            <OutreachCapabilityOption
              campaignType={option.value}
              description={translateText(option.descriptionKey)}
              key={option.value}
              label={translateText(option.labelKey)}
              layout="stack"
              platform={platform}
              value={option.value}
            />
          ))}
        </OptionTileGroup>
      </div>
    </div>
  );
}

function OutreachCapabilityOption({
  campaignType,
  description,
  icon,
  label,
  layout = 'row',
  platform,
  value,
}: {
  campaignType: CampaignType;
  description?: string;
  icon?: ReactNode;
  label: string;
  layout?: 'row' | 'stack';
  platform: CampaignPlatform;
  value: string;
}) {
  const evaluation = evaluateOutreachCapability({ campaignType, platform });
  const isUnavailable = !isOutreachPairExecutable(evaluation);
  const reason = isUnavailable ? evaluation.ui.body : undefined;

  return (
    <OptionTile
      description={reason ?? description}
      icon={icon}
      isUnavailable={isUnavailable}
      layout={layout}
      title={label}
      value={value}
    />
  );
}
