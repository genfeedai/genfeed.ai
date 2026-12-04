import {
  formatFileSize,
  getLatestDesktopBuild,
} from '@data/desktop-release.data';
import DesktopContent from '@public/desktop/desktop-content';
import { createPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';

export const dynamic = 'force-static';
export const revalidate = 300;

export const generateMetadata = createPageMetadataWithCanonical(
  'Download Genfeed for Desktop',
  'Run the full Genfeed content OS as a native macOS app. Local workspace, bring-your-own-key generation, and the same account as the web app.',
  '/desktop',
);

/**
 * Statically generated and ISR-revalidated every five minutes (matching the
 * GitHub release lookup cache). Visitor OS highlighting is applied
 * progressively on the client via `useSyncExternalStore` so this route stays
 * edge-cacheable without calling `headers()`.
 */
export default async function Desktop() {
  const build = await getLatestDesktopBuild();

  return (
    <DesktopContent
      downloadUrl={build?.downloadUrl ?? null}
      fileSize={formatFileSize(build?.fileSizeBytes ?? null)}
      version={build?.version ?? null}
    />
  );
}
