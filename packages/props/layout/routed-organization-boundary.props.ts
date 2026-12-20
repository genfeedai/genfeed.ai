import type { LayoutProps } from '@props/layout/layout.props';
import type { ReactNode } from 'react';

export type RoutedOrganizationBoundaryProps = LayoutProps & {
  /** This page for another organization; by default the same path in it. */
  createHref?: (organizationSlug: string) => string;
  /** Shown while the organization is confirmed; by default the app frame. */
  pendingView?: ReactNode;
};
