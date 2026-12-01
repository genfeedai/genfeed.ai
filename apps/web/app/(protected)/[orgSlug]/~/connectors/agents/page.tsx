import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { ConnectorsSection } from '../connectors-shell';
import ConnectorsAgentsContent from './content';

export const generateMetadata = createPageMetadata('Connect Genfeed');

export default function ConnectorsAgentsPage() {
  return (
    <ConnectorsSection>
      <ConnectorsAgentsContent />
    </ConnectorsSection>
  );
}
