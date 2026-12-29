import { getToolRelatedLinks } from '@data/related-links.data';
import { IS_YOUTUBE_OUTLIERS_PAUSED } from '@genfeedai/contracts';
import YoutubeOutliersContent from '@public/tools/youtube-outliers/youtube-outliers-content';
import RelatedLinks from '@web-components/content/RelatedLinks';
import { createPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';
import PageLayout from '@web-components/PageLayout';

export const generateMetadata = createPageMetadataWithCanonical(
  'YouTube Outlier Finder',
  IS_YOUTUBE_OUTLIERS_PAUSED
    ? 'The YouTube outlier finder is paused for now. The other free Genfeed tools still work, with no signup.'
    : 'Paste a YouTube channel and see the videos that got far more views than that channel usually gets. Free, no signup.',
  '/tools/youtube-outliers',
);

export default function YoutubeOutliersPage(): React.ReactElement {
  // The hero, footer and copy render on the server; only the tool hydrates.
  // While the tool is paused, the hero is the notice.
  return (
    <PageLayout
      compact
      description={
        IS_YOUTUBE_OUTLIERS_PAUSED
          ? 'This tool is paused for now. The other free tools below still work.'
          : "Paste a YouTube channel. See its videos that beat the channel's usual views by 3x or more, then remix the idea."
      }
      title="YouTube outlier finder"
    >
      {IS_YOUTUBE_OUTLIERS_PAUSED ? null : <YoutubeOutliersContent />}
      <RelatedLinks
        links={getToolRelatedLinks('/tools/youtube-outliers')}
        title="More free tools"
      />
    </PageLayout>
  );
}
