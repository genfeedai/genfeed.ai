import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { useLocale, useTranslations } from 'next-intl';

const VIDEO_FORMAT = /video|reel|short/i;
const CAROUSEL_FORMAT = /carousel|slides/i;

interface PostBreakdownProps {
  metric: string;
  value: number | null;
  median: number | null;
  sampleSize: number;
  format: string | null;
  distribution: 'organic' | 'uncertain' | null;
}

export default function PostBreakdown({
  metric,
  value,
  median,
  sampleSize,
  format,
  distribution,
}: PostBreakdownProps) {
  const t = useTranslations('pages.analytics.breakdown');
  const locale = useLocale();
  if (
    (metric !== 'views' && metric !== 'impressions') ||
    value == null ||
    median == null ||
    !Number.isFinite(value) ||
    !Number.isFinite(median) ||
    median <= 0 ||
    value <= median ||
    sampleSize < 1
  )
    return null;
  const experiment = VIDEO_FORMAT.test(format ?? '')
    ? 'videoTest'
    : CAROUSEL_FORMAT.test(format ?? '')
      ? 'carouselTest'
      : 'textTest';
  return (
    <section className="space-y-2">
      <Heading as="h3" size="md">
        {t('heading')}
      </Heading>
      <Text as="p" size="sm">
        {t(metric, {
          delta: (value - median).toLocaleString(locale),
          count: sampleSize.toLocaleString(locale),
        })}
      </Text>
      {distribution && (
        <Text as="p" size="sm" color="muted">
          {t(distribution)}
        </Text>
      )}
      <Text as="p" size="sm">
        {t(experiment)}
      </Text>
    </section>
  );
}
