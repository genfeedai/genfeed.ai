'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import type { AdminFlagAccess } from '@/features/admin/props/admin-flags.props';

const ACCESS_PARAM = 'access';
const ACCESS_VALUES: readonly AdminFlagAccess[] = [
  'off',
  'preview',
  'released',
];

/** The Flags access filter, kept in the URL as `access`; no value means every row. */
export function useAdminFlagAccessParam(): {
  access: AdminFlagAccess | 'all';
  setAccess: (value: AdminFlagAccess | 'all') => void;
} {
  const { replace } = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchParamsString = searchParams?.toString() ?? '';

  const access = useMemo(() => {
    const value = new URLSearchParams(searchParamsString).get(ACCESS_PARAM);
    return ACCESS_VALUES.find((candidate) => candidate === value) ?? 'all';
  }, [searchParamsString]);

  const setAccess = useCallback(
    (value: AdminFlagAccess | 'all') => {
      const params = new URLSearchParams(searchParamsString);
      if (value === 'all') params.delete(ACCESS_PARAM);
      else params.set(ACCESS_PARAM, value);
      const queryString = params.toString();
      replace(queryString ? `${pathname}?${queryString}` : pathname, {
        scroll: false,
      });
    },
    [pathname, replace, searchParamsString],
  );

  return { access, setAccess };
}
