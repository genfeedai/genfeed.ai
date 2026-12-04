import {
  APP_ROUTES,
  createOrganizationAppRoute,
} from '@genfeedai/contracts/constants';
import { redirect } from 'next/navigation';

export default async function OrganizationSettingsRedirect({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  return redirect(
    createOrganizationAppRoute(orgSlug, APP_ROUTES.SETTINGS.GENERAL),
  );
}
