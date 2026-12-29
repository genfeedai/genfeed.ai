import type { staticSurfaceClassNames } from '@genfeedai/ui/static/surface';

const COPY_PREFIX_PATTERN = /^Copy /;

const COPY_ICON =
  '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" /></svg>';

/** The icon and text of a copy button; the page script swaps only the text. */
export function renderCopyLabel(text: string): string {
  return `${COPY_ICON}<span data-copy-label>${text}</span>`;
}

/** "Copy Codex command" names the button; the bar above the code says "Codex command". */
function blockTitle(label: string): string {
  const name = label.replace(COPY_PREFIX_PATTERN, '');
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/**
 * A titled command or prompt with its own copy button. Every setup tab uses
 * this, so the page script only has to know element ids, not one markup shape
 * per client. Long prompts scroll inside the block.
 */
export function renderCommandBlock(params: {
  id: string;
  label: string;
  textSafe: string;
  ui: typeof staticSurfaceClassNames;
}): string {
  const { id, label, textSafe, ui } = params;
  return `<div class="command">
          <div class="command-bar">
            <span>${blockTitle(label)}</span>
            <button class="${ui.buttonGhost}" type="button" data-copy-source="${id}" aria-label="${label}">${renderCopyLabel('Copy')}</button>
          </div>
          <pre class="${ui.codeBlock}" tabindex="0"><code id="${id}">${textSafe}</code></pre>
        </div>`;
}
