import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { TableOrganizationCellProps } from '@genfeedai/props/ui/display/table-organization-cell.props';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { focusRingClassName } from '@ui/primitives/focus-ring';
import Link from 'next/link';

/**
 * An organization in a table cell: its tile and its name on one line. The one
 * cell every admin table uses for an organization, so they read the same
 * everywhere. A name the record does not carry shows `fallback`, never an
 * empty cell.
 */
export default function TableOrganizationCell({
  fallback,
  href,
  linkLabel,
  logo,
  name,
}: TableOrganizationCellProps) {
  const label = name?.trim() || fallback;

  const content = (
    <>
      <BrandAvatar alt="" name={label} size="sm" src={logo ?? undefined} />
      <span className="min-w-0 truncate font-medium">{label}</span>
    </>
  );

  return href ? (
    <Link
      aria-label={linkLabel}
      className={cn(
        'flex min-w-0 items-center gap-2 rounded-sm hover:text-primary',
        focusRingClassName,
      )}
      href={href}
    >
      {content}
    </Link>
  ) : (
    <span className="flex min-w-0 items-center gap-2">{content}</span>
  );
}
