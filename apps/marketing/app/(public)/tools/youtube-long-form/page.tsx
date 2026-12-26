import { getToolRelatedLinks } from '@data/related-links.data';
import YoutubeLongFormContent from '@public/tools/youtube-long-form/youtube-long-form-content';
import RelatedLinks from '@web-components/content/RelatedLinks';
import { createPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';
import PageLayout from '@web-components/PageLayout';

export const generateMetadata = createPageMetadataWithCanonical(
  'Video to Article and Newsletter',
  'Upload a video and turn it into a standard article, LinkedIn article, X article, or newsletter.',
  '/tools/youtube-long-form',
);

export default function YoutubeLongFormPage(): React.ReactElement {
  // The hero, footer and copy render on the server; only the tool hydrates.
  return (
    <PageLayout
      compact
      description="Upload a video once and turn what was said into a publish-ready article or newsletter."
      title="Video to article and newsletter"
    >
      <YoutubeLongFormContent />
      <RelatedLinks
        links={getToolRelatedLinks('/tools/youtube-long-form')}
        title="More free tools"
      />
    </PageLayout>
  );
}
