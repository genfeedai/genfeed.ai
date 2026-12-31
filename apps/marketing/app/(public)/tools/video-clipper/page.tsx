import { getToolRelatedLinks } from '@data/related-links.data';
import VideoClipperContent from '@public/tools/video-clipper/video-clipper-content';
import RelatedLinks from '@web-components/content/RelatedLinks';
import { createPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';
import PageLayout from '@web-components/PageLayout';

export const generateMetadata = createPageMetadataWithCanonical(
  'Video to Transcript and Clips — Free AI Tool',
  'Upload a video and get a timestamped transcript, three clip recommendations, and one free preview clip.',
  '/tools/video-clipper',
);

export default function VideoClipperPage(): React.ReactElement {
  // The hero, footer and copy render on the server; only the tool hydrates.
  return (
    <PageLayout
      compact
      description="Upload your video. Get a timestamped transcript, three AI-selected short-form moments, and one rendered preview before signup."
      title="Video to transcript and clips"
    >
      <VideoClipperContent />
      <RelatedLinks
        links={getToolRelatedLinks('/tools/video-clipper')}
        title="More free tools"
      />
    </PageLayout>
  );
}
