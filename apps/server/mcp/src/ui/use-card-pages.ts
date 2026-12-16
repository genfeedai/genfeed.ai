import type { McpCard } from '@mcp/shared/interfaces/mcp-app.interface';
import type {
  CardPages,
  CardPagesOptions,
} from '@mcp/shared/interfaces/mcp-preview.interface';
import { useState } from 'react';

/** Posts or files a result shows at once; the pager reaches the rest. */
const CARDS_PER_PAGE = 6;
const NO_CARDS: McpCard[] = [];

/** Splits a long result into pages; the pager is undefined when it fits one. */
export function useCardPages({
  view,
  isBrandList,
  onTurn,
}: CardPagesOptions): CardPages {
  const [page, setPage] = useState({ view, index: 0 });
  // A page belongs to the view it was turned in: a new result starts at its first.
  const index = page.view === view ? page.index : 0;
  const cards = view?.cards ?? NO_CARDS;
  // An approval covers every card in its view, so none may hide on another page.
  if (
    !view ||
    view.isApproval ||
    isBrandList ||
    view.layout === 'calendar' ||
    view.layout === 'versions' ||
    cards.length <= CARDS_PER_PAGE
  )
    return { cards };
  const pageCount = Math.ceil(cards.length / CARDS_PER_PAGE);
  function turnTo(next: number) {
    setPage({ view, index: next });
    onTurn();
  }
  return {
    cards: cards.slice(index * CARDS_PER_PAGE, (index + 1) * CARDS_PER_PAGE),
    pager: {
      hasNext: index < pageCount - 1,
      hasPrevious: index > 0,
      nextLabel: 'Next page',
      onNext: () => turnTo(index + 1),
      onPrevious: () => turnTo(index - 1),
      previousLabel: 'Previous page',
      status: `Page ${index + 1} of ${pageCount}`,
    },
  };
}
