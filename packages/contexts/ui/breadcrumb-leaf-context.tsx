'use client';

import type {
  BreadcrumbLeaf,
  BreadcrumbLeafContextValue,
  BreadcrumbLeafProviderProps,
} from '@props/ui/breadcrumb-leaf.props';
import {
  createContext,
  use,
  useCallback,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';

const BreadcrumbLeafContext = createContext<BreadcrumbLeafContextValue | null>(
  null,
);

/** An item can be the page itself or the parent of a section such as Calendar. */
export function breadcrumbRecordPath(
  pathname: string,
  key: string,
): string | undefined {
  const suffix = `/${key}`;
  if (pathname.endsWith(suffix)) return pathname;
  const parent = pathname.slice(0, pathname.lastIndexOf('/'));
  return parent.endsWith(suffix) ? parent : undefined;
}

/**
 * Lets a page name the last breadcrumb segment of the shell topbar when the
 * label is data the layout does not own (a run title, a draft name). The
 * layout reads it with {@link useBreadcrumbLeaf}; pages publish it with
 * {@link useRegisterBreadcrumbLeaf}.
 */
export function BreadcrumbLeafProvider({
  children,
  pathname = '',
}: BreadcrumbLeafProviderProps) {
  const [scope, setScope] = useState(pathname);
  const [leaf, setLeaf] = useState<BreadcrumbLeaf | null>(null);
  // Drop the outgoing page's registration before rendering the new route,
  // even when unrelated records share an id. Keep the setters stable so an
  // outgoing page still mounted during navigation cannot republish its title.
  if (scope !== pathname) {
    setScope(pathname);
    // A shared detail layout can outlive a change of tab.
    const record = leaf && breadcrumbRecordPath(scope, leaf.key);
    if (
      !leaf ||
      !record ||
      record !== breadcrumbRecordPath(pathname, leaf.key)
    ) {
      setLeaf(null);
    }
  }
  const clearLeaf = useCallback(
    (key: string) =>
      setLeaf((current) => (current?.key === key ? null : current)),
    [],
  );
  const value = useMemo<BreadcrumbLeafContextValue>(
    () => ({ clearLeaf, leaf, setLeaf }),
    [clearLeaf, leaf],
  );

  return (
    <BreadcrumbLeafContext value={value}>{children}</BreadcrumbLeafContext>
  );
}

/** The label a page has published, or `null`. Always `null` outside the shell. */
export function useBreadcrumbLeaf(): BreadcrumbLeaf | null {
  return use(BreadcrumbLeafContext)?.leaf ?? null;
}

/** Publishes `label` for the record `key` until the page unmounts. */
export function useRegisterBreadcrumbLeaf(
  key: string,
  label: string | undefined,
): void {
  const context = use(BreadcrumbLeafContext);
  const setLeaf = context?.setLeaf;
  const clearLeaf = context?.clearLeaf;

  // use-effect-audit: ignore registers a breadcrumb leaf and clears it on unmount
  useLayoutEffect(() => {
    const title = label?.trim();
    if (!setLeaf || !clearLeaf || !key || !title || title === key) {
      return;
    }

    setLeaf({ key, label: title });
    return () => clearLeaf(key);
  }, [clearLeaf, key, label, setLeaf]);
}
