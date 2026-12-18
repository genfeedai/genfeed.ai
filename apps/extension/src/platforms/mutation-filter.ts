import { GROUP_ATTRIBUTE } from '~platforms/ui/menu';
import { GENFEED_HOST_ATTRIBUTE } from '~theme/content-theme';

/**
 * Places whose DOM churn never changes what the content script reacts to: the
 * text the person is typing, and the nodes Genfeed itself put on the page. X
 * re-renders its editor on every keystroke, so reacting to these made the
 * page lag.
 */
const QUIET_SELECTOR = [
  '[contenteditable="true"]',
  '[data-testid^="tweetTextarea"]',
  `[${GROUP_ATTRIBUTE}]`,
  `[${GENFEED_HOST_ATTRIBUTE}]`,
].join(', ');

function elementOf(node: Node): Element | null {
  return node.nodeType === Node.ELEMENT_NODE
    ? (node as Element)
    : node.parentElement;
}

/**
 * Whether a mutation happened inside the composer's editor or inside a node
 * Genfeed injected, and so can be ignored.
 */
function isQuietMutation(mutation: MutationRecord): boolean {
  const target = elementOf(mutation.target);
  return target !== null && target.closest(QUIET_SELECTOR) !== null;
}

/** The mutations of a batch that are worth reacting to. */
export function meaningfulMutations(
  mutations: readonly MutationRecord[],
): MutationRecord[] {
  return mutations.filter((mutation) => !isQuietMutation(mutation));
}

/** Batch only the inserted branches, never the existing timeline. */
export function observeAddedElements(
  root: Node,
  onChange: (roots: ReadonlySet<Element>) => void,
  delayMs: number,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pending = new Set<Element>();
  const observer = new MutationObserver((mutations) => {
    if (document.hidden) return;
    for (const mutation of mutations) {
      if (!mutation.addedNodes.length || isQuietMutation(mutation)) continue;
      for (const node of mutation.addedNodes) {
        if (
          node instanceof Element &&
          !node.hasAttribute(GENFEED_HOST_ATTRIBUTE)
        )
          pending.add(node);
      }
    }
    if (!pending.size || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (!document.hidden) onChange(pending);
      pending.clear();
    }, delayMs);
  });
  observer.observe(root, { childList: true, subtree: true });
  return () => {
    observer.disconnect();
    clearTimeout(timer);
    pending.clear();
  };
}
