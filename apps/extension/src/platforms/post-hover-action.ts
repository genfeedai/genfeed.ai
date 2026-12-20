import { openAskGenfeed } from '~platforms/ask-genfeed';
import type { PlatformConfig } from '~platforms/config';
import { genfeedMark } from '~platforms/ui/icons';
import { createShadowHost } from '~platforms/ui/tokens';
import {
  applyContentThemeToElement,
  GENFEED_HOST_ATTRIBUTE,
} from '~theme/content-theme';

const BUTTON_ID = 'genfeed-ask-button';
const BUTTON_SIZE_PX = 30;
const TOP_OFFSET_PX = 44;
const VIEWPORT_MARGIN_PX = 4;
/** Keeps the button clear of a site's sticky header when a post starts above it. */
const MIN_TOP_PX = 64;

const BUTTON_CSS = `
  :host { all: initial; position: fixed; z-index: 2147483645; }
  :host([hidden]) { display: none; }
  button {
    box-sizing: border-box; display: grid; place-items: center; padding: 0; cursor: pointer;
    width: ${BUTTON_SIZE_PX}px; height: ${BUTTON_SIZE_PX}px; border: 1px solid var(--border); border-radius: 50%;
    background: var(--card); color: var(--text); box-shadow: var(--shadow);
  }
  button:hover { color: var(--accent); border-color: var(--accent); }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  button svg { display: block; width: 18px; height: 18px; }
`;

/** The whole post: a comment or quoted post inside it uses the same container. */
function findPost(target: Element, container: string): Element | null {
  let post = target.closest(container);
  for (let outer = post; outer; ) {
    post = outer;
    outer = outer.parentElement?.closest(container) ?? null;
  }
  return post;
}

/**
 * Shows one Genfeed button on the post under the pointer. A single listener
 * serves the whole page and a single button moves between posts, so posts cost
 * nothing until the pointer reaches them, and are read only after a click.
 */
export function watchPostHover(
  platform: PlatformConfig,
  platformName: string,
): () => void {
  const { postContainer } = platform.selectors;
  if (!platform.readPostUrl || !postContainer) return () => {};

  let current: Element | null = null;
  let host: HTMLDivElement | undefined;

  const hide = (): void => {
    current = null;
    if (host) host.hidden = true;
    document.removeEventListener('scroll', hide, true);
  };

  const createButton = (): HTMLDivElement => {
    const created = createShadowHost({ css: BUTTON_CSS, id: BUTTON_ID });
    const button = document.createElement('button');
    button.type = 'button';
    button.title = 'Ask Genfeed';
    button.setAttribute('aria-label', 'Ask Genfeed about this post');
    button.innerHTML = genfeedMark;
    button.addEventListener('click', () => {
      const post = current;
      if (!post?.isConnected) return;
      openAskGenfeed({ platform, platformName, post }, button);
      hide();
    });
    created.root.appendChild(button);
    return created.host;
  };

  const show = (post: Element): void => {
    const rect = post.getBoundingClientRect();
    const top = Math.max(rect.top + TOP_OFFSET_PX, MIN_TOP_PX);
    // Centered on the post's right edge, over its padding and not its own buttons.
    const left = Math.min(
      rect.right - BUTTON_SIZE_PX / 2,
      window.innerWidth - BUTTON_SIZE_PX - VIEWPORT_MARGIN_PX,
    );
    if (top + BUTTON_SIZE_PX > rect.bottom) {
      hide();
      return;
    }
    host ??= createButton();
    if (!host.isConnected) document.body.appendChild(host);
    applyContentThemeToElement(host);
    host.style.top = `${top}px`;
    host.style.left = `${left}px`;
    host.hidden = false;
    current = post;
    document.addEventListener('scroll', hide, { capture: true, passive: true });
  };

  const onPointerOver = ({ target }: PointerEvent): void => {
    if (!(target instanceof Element) || current?.contains(target)) return;
    if (target.closest(`[${GENFEED_HOST_ATTRIBUTE}]`)) return;
    const post = findPost(target, postContainer);
    if (post) show(post);
    else if (current) hide();
  };

  document.addEventListener('pointerover', onPointerOver, { passive: true });
  return () => {
    document.removeEventListener('pointerover', onPointerOver);
    hide();
    host?.remove();
  };
}
