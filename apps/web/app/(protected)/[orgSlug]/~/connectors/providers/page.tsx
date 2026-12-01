import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { ConnectorsSection } from '../connectors-shell';
import SettingsIntegrationsPage from './content';

export const generateMetadata = createPageMetadata('Provider keys');

export default function ConnectorsProvidersRoute() {
  return (
    <ConnectorsSection>
      <SettingsIntegrationsPage />
    </ConnectorsSection>
  );
}
