import { cn } from '@genfeedai/helpers';

interface CreatorTileGridProps {
  children: React.ReactNode;
  /** The full lists add a fifth column on a wide screen. */
  isWide?: boolean;
}

/**
 * The one grid of every card on a creator's pages, posts and articles alike:
 * two across on a phone, three from `sm`, five on a wide list. The tiles wrap
 * and grow, so the last row never leaves a gap: a lone tile takes the whole
 * row, two share it, and a full row is unchanged. The tiles have a fixed
 * height, so a stretched tile gets wider, not taller.
 *
 * Each basis is one column minus half a pixel, so rounding can never push the
 * last tile of a full row onto the next line.
 */
export default function CreatorTileGrid({
  children,
  isWide = false,
}: CreatorTileGridProps): React.ReactElement {
  return (
    <div
      className={cn(
        'flex flex-wrap gap-2 sm:gap-3',
        '[&>*]:min-w-0 [&>*]:grow [&>*]:basis-[calc((100%_-_0.5rem)/2_-_0.5px)]',
        'sm:[&>*]:basis-[calc((100%_-_1.5rem)/3_-_0.5px)]',
        isWide && 'lg:[&>*]:basis-[calc((100%_-_3rem)/5_-_0.5px)]',
      )}
    >
      {children}
    </div>
  );
}
