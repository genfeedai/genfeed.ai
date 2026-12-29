'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import UsagePages from '@/features/settings/cost-usage/UsagePages';

export default function BrandUsageContent({ subpage }: { subpage?: string }) {
  const { brandId } = useBrand();
  if (!brandId) {
    return null;
  }
  return <UsagePages lockedBrandId={brandId} subpage={subpage} />;
}
