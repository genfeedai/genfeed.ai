import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@ui/primitives/breadcrumb';
import Link from 'next/link';
import { Fragment } from 'react';
import type { AdsBreadcrumbProps } from '@/features/ads/props/ads-manager.props';

/** Ad account, campaign, ad set: where the list below sits. */
export default function AdsBreadcrumb({ entries }: AdsBreadcrumbProps) {
  return (
    <Breadcrumb>
      <BreadcrumbList>
        {entries.map(({ href, label }, index) => (
          <Fragment key={href ?? 'current'}>
            {index > 0 ? <BreadcrumbSeparator /> : null}
            <BreadcrumbItem>
              {href ? (
                <BreadcrumbLink asChild>
                  <Link href={href}>{label}</Link>
                </BreadcrumbLink>
              ) : (
                <BreadcrumbPage>{label}</BreadcrumbPage>
              )}
            </BreadcrumbItem>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
