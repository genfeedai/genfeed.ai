import { Suspense } from 'react';
import BrandSettingsRedirect from './brand-settings-redirect';

/**
 * Bare `/:org/:brand/settings` is the settings shell, not a page. Profile is
 * the brand's settings home.
 */
export default function BrandSettingsIndexPage({
  params,
}: {
  params: Promise<{ brandSlug: string; orgSlug: string }>;
}) {
  return (
    <Suspense fallback={null}>
      <BrandSettingsRedirect params={params} />
    </Suspense>
  );
}
