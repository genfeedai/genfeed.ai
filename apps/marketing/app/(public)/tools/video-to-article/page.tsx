import { getToolRelatedLinks } from '@data/related-links.data';
import VideoToArticleContent from '@public/tools/video-to-article/video-to-article-content';
import RelatedLinks from '@web-components/content/RelatedLinks';
import { createPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';
import PageLayout from '@web-components/PageLayout';

export const generateMetadata = createPageMetadataWithCanonical(
  'Video to Article and Newsletter',
  'Upload a video and turn it into a standard article, LinkedIn article, X article, or newsletter.',
  '/tools/video-to-article',
);

export default function VideoToArticlePage(): React.ReactElement {
  // The hero, footer and copy render on the server; only the tool hydrates.
  return (
    <PageLayout
      compact
      description="Upload a video once and turn what was said into a publish-ready article or newsletter."
      title="Video to article and newsletter"
    >
      <VideoToArticleContent />
      <RelatedLinks
        links={getToolRelatedLinks('/tools/video-to-article')}
        title="More free tools"
      />
    </PageLayout>
  );
}
