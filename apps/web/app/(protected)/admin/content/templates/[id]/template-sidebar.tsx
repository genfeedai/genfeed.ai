import { Badge } from '@ui/primitives/badge';
import DateText from '@ui/time/DateText';
import { Text } from '@ui/typography/text';
import { useTranslations } from 'next-intl';
import type { TemplateSidebarProps as Props } from '@/features/admin/props/templates.props';
import { DetailCard, MetadataRow } from './template-detail-helpers';

export default function TemplateSidebar({
  metadata,
  performance,
  createdAt,
  updatedAt,
}: Props) {
  const translate = useTranslations('pages.adminTemplates');

  return (
    <div className="flex flex-col gap-6">
      <DetailCard title={translate('sidebar.metadata')}>
        <div className="flex flex-col gap-2 text-sm">
          {metadata?.version && (
            <MetadataRow label={translate('sidebar.version')}>
              {metadata.version}
            </MetadataRow>
          )}
          {metadata?.author && (
            <MetadataRow label={translate('sidebar.author')}>
              {metadata.author}
            </MetadataRow>
          )}
          {metadata?.estimatedTime && (
            <MetadataRow label={translate('sidebar.estimatedTime')}>
              {translate('sidebar.minutes', { count: metadata.estimatedTime })}
            </MetadataRow>
          )}
          {metadata?.requiredFeatures &&
            metadata.requiredFeatures.length > 0 && (
              <div>
                <Text size="sm" weight="medium">
                  {translate('sidebar.requiredFeatures')}{' '}
                </Text>
                <div className="flex flex-wrap gap-2 mt-1">
                  {metadata.requiredFeatures.map((feature) => (
                    <Badge key={feature} variant="secondary">
                      {feature}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          {metadata?.compatiblePlatforms &&
            metadata.compatiblePlatforms.length > 0 && (
              <div>
                <Text size="sm" weight="medium">
                  {translate('sidebar.compatiblePlatforms')}{' '}
                </Text>
                <div className="flex flex-wrap gap-2 mt-1">
                  {metadata.compatiblePlatforms.map((platform) => (
                    <Badge key={platform} variant="secondary">
                      {platform}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
        </div>
      </DetailCard>

      <DetailCard title={translate('sidebar.performance')}>
        <div className="flex flex-col gap-2 text-sm">
          {performance?.usageCount !== undefined && (
            <MetadataRow label={translate('sidebar.usageCount')}>
              {performance.usageCount}
            </MetadataRow>
          )}
          {performance?.rating !== undefined && (
            <MetadataRow label={translate('sidebar.rating')}>
              {performance.rating.toFixed(1)} / 5.0
            </MetadataRow>
          )}
          {performance?.reviews !== undefined && (
            <MetadataRow label={translate('sidebar.reviews')}>
              {performance.reviews}
            </MetadataRow>
          )}
          {performance?.avgEngagement !== undefined && (
            <MetadataRow label={translate('sidebar.avgEngagement')}>
              {performance.avgEngagement.toFixed(1)}
            </MetadataRow>
          )}
          {performance?.avgReach !== undefined && (
            <MetadataRow label={translate('sidebar.avgReach')}>
              {performance.avgReach.toFixed(1)}
            </MetadataRow>
          )}
          {performance?.successRate !== undefined && (
            <MetadataRow label={translate('sidebar.successRate')}>
              {(performance.successRate * 100).toFixed(1)}%
            </MetadataRow>
          )}
        </div>
      </DetailCard>

      <DetailCard title={translate('sidebar.timestamps')}>
        <div className="flex flex-col gap-2 text-sm">
          {createdAt && (
            <MetadataRow label={translate('sidebar.created')}>
              <DateText value={createdAt} />
            </MetadataRow>
          )}
          {updatedAt && (
            <MetadataRow label={translate('sidebar.updated')}>
              <DateText value={updatedAt} />
            </MetadataRow>
          )}
        </div>
      </DetailCard>
    </div>
  );
}
