import { Suspense } from 'react';
import OrganizationSettingsRedirect from './organization-settings-redirect';

export default function OrganizationSettingsIndexPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return (
    <Suspense fallback={null}>
      <OrganizationSettingsRedirect params={params} />
    </Suspense>
  );
}
