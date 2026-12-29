'use client';

import { hasPrivatePath } from '@genfeedai/helpers/security/private-path.helper';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

// Tags can read the entire URL even when the data layer has no private fields.
export default function PublicPageTags({ children }: { children: ReactNode }) {
  const path = usePathname();
  if (!path || hasPrivatePath(path)) return null;
  return children;
}
