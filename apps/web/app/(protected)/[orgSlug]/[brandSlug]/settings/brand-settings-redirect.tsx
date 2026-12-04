import {
  APP_ROUTES,
  createBrandAppRoute,
} from '@genfeedai/contracts/constants';
import { redirect } from 'next/navigation';

export default async function BrandSettingsRedirect({
  params,
}: {
  params: Promise<{ brandSlug: string; orgSlug: string }>;
}) {
  const { brandSlug, orgSlug } = await params;
  return redirect(
    createBrandAppRoute(orgSlug, brandSlug, APP_ROUTES.SETTINGS.PROFILE),
  );
}
