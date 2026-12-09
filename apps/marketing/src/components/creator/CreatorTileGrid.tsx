import { cn } from '@genfeedai/helpers';

interface CreatorTileGridProps {
  children: React.ReactNode;
  /** The full lists add a fifth column on a wide screen. */
  isWide?: boolean;
}

/**
 * The one grid of every card on a creator's pages, posts and articles alike:
 * two across on a phone, three from `sm`, five on a wide list. On a phone a
 * last card with no partner takes the whole row instead of leaving a gap.
 */
export default function CreatorTileGrid({
  children,
  isWide = false,
}: CreatorTileGridProps): React.ReactElement {
  return (
    <div
      className={cn(
        'grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3',
        'max-sm:[&>:last-child:nth-child(odd)]:col-span-2',
        isWide && 'lg:grid-cols-5',
      )}
    >
      {children}
    </div>
  );
}
