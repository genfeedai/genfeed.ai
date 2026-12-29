import { IS_YOUTUBE_OUTLIERS_PAUSED } from '@genfeedai/contracts';
import ToolsContent from '@public/tools/tools-content';
import { createPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';

export const generateMetadata = createPageMetadataWithCanonical(
  'Free AI Tools for Models and Content Creation',
  IS_YOUTUBE_OUTLIERS_PAUSED
    ? 'Choose an AI model, turn YouTube into an article or newsletter and find clips with free Genfeed tools. Useful results before signup.'
    : 'Choose an AI model, turn YouTube into an article or newsletter, find clips and spot breakout videos with free Genfeed tools. Useful results before signup.',
  '/tools',
);

export default function ToolsPage(): React.ReactElement {
  return <ToolsContent />;
}
