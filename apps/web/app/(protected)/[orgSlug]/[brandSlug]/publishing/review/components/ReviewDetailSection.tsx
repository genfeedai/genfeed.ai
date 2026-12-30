import { DefinitionDetail, DefinitionTerm } from '@genfeedai/ui';
import type {
  ReviewDetailRowProps,
  ReviewDetailSectionProps,
} from '@/props/publishing/review-queue.props';

/** One titled block of the Details tab. */
export function ReviewDetailSection({
  children,
  title,
}: ReviewDetailSectionProps) {
  return (
    <section className="space-y-3 border-b border-border px-4 py-4 last:border-b-0">
      <h3 className="text-sm font-medium text-foreground">{title}</h3>
      {children}
    </section>
  );
}

/** One fact, inside a `DefinitionList`. Nothing recorded, nothing shown. */
export function ReviewDetailRow({ label, value }: ReviewDetailRowProps) {
  if (value === undefined || value === null || value === '') return null;
  return (
    <div className="flex items-start justify-between gap-4">
      <DefinitionTerm>{label}</DefinitionTerm>
      <DefinitionDetail variant="value">{value}</DefinitionDetail>
    </div>
  );
}
