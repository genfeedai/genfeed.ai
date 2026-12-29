import { activateComposer } from '~platforms/composer-helpers';
import type { PlatformConfig } from '~platforms/config';
import { attachMediaToComposer } from '~platforms/media-attach';
import { icons } from '~platforms/ui/icons';
import { element, openPanel } from '~platforms/ui/panel';
import { showToast } from '~platforms/ui/toast';
import type { PageLibraryItem } from '~types/extension';

const PICKER_ID = 'genfeed-library-picker';

const PICKER_CSS = `
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
  .tile {
    position: relative; aspect-ratio: 1; padding: 0; overflow: hidden; cursor: pointer;
    border: 1px solid var(--border); border-radius: 10px; background: var(--hover); color: var(--muted);
  }
  .tile:hover, .tile:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  .tile:disabled { cursor: progress; opacity: 0.6; }
  .tile img { display: block; width: 100%; height: 100%; object-fit: cover; }
  .tile .placeholder { display: flex; width: 100%; height: 100%; align-items: center; justify-content: center; }
  .tile .badge {
    position: absolute; left: 6px; bottom: 6px; padding: 1px 6px; border-radius: 9999px;
    background: rgba(0, 0, 0, 0.7); color: #fff; font-size: 11px; font-weight: 600;
  }
`;

interface PickerResponse {
  dataUrl?: string;
  error?: string;
  filename?: string;
  items?: PageLibraryItem[];
  success?: boolean;
}

/**
 * A small grid of the active brand's Library images and videos, opened from the
 * page menu. Picking one attaches it to the reply box the way a person would,
 * and posts nothing. A site that cannot take the file gets an Open asset button.
 */
export function openLibraryPicker(
  platform: PlatformConfig | null,
  anchor: Element | null,
): void {
  const { dismiss, host, note, panel, showNote } = openPanel({
    anchor,
    css: PICKER_CSS,
    id: PICKER_ID,
    note: 'Loading your Library…',
    title: 'Attach from Library',
  });
  const grid = element('div', 'grid');
  panel.append(grid);

  const offerOpen = (item: PageLibraryItem, message: string): void => {
    showNote(message, true);
    panel.querySelector('.open')?.remove();
    const open = element('button', 'open', 'Open asset');
    open.type = 'button';
    open.addEventListener('click', () => {
      void chrome.runtime.sendMessage({
        event: 'pageLibraryOpen',
        reference: item.reference,
      });
      dismiss();
    });
    note.after(open);
  };

  const attach = async (
    item: PageLibraryItem,
    tile: HTMLButtonElement,
  ): Promise<void> => {
    for (const other of grid.querySelectorAll('button')) other.disabled = true;
    showNote(`Attaching ${item.kind}…`);
    try {
      const response = (await chrome.runtime.sendMessage({
        event: 'pageLibraryFile',
        reference: item.reference,
      })) as PickerResponse | undefined;
      if (!response?.success || !response.dataUrl || !response.filename) {
        offerOpen(item, response?.error ?? 'Could not download this asset.');
        return;
      }
      await activateComposer(platform);
      const outcome = await attachMediaToComposer(
        platform,
        response.dataUrl,
        response.filename,
      );
      if (outcome === 'attached') {
        showToast(`Added the ${item.kind} to the reply box. Review and post.`);
        dismiss();
        return;
      }
      offerOpen(item, `This site can't take the ${item.kind} here.`);
    } finally {
      for (const other of grid.querySelectorAll('button'))
        other.disabled = false;
      tile.blur();
    }
  };

  const render = (items: PageLibraryItem[]): void => {
    if (items.length === 0) {
      showNote("This brand's Library has no images or videos yet.");
      return;
    }
    note.hidden = true;
    for (const item of items) {
      const tile = element('button', 'tile');
      tile.type = 'button';
      tile.title = item.title;
      tile.setAttribute('aria-label', `Attach ${item.kind}: ${item.title}`);
      if (item.thumbnail) {
        const image = element('img');
        image.src = item.thumbnail;
        image.alt = '';
        tile.appendChild(image);
      } else {
        const placeholder = element('span', 'placeholder');
        placeholder.innerHTML =
          item.kind === 'video' ? icons.video : icons.image;
        tile.appendChild(placeholder);
      }
      if (item.kind === 'video')
        tile.appendChild(element('span', 'badge', 'Video'));
      tile.addEventListener('click', () => {
        void attach(item, tile);
      });
      grid.appendChild(tile);
    }
  };

  void chrome.runtime
    .sendMessage({ event: 'pageLibraryList' })
    .then((response: PickerResponse | undefined) => {
      if (!host.isConnected) return;
      if (!response?.success || !response.items) {
        showNote(response?.error ?? 'Could not load your Library.', true);
        return;
      }
      render(response.items);
    })
    .catch(() => {
      if (host.isConnected)
        showNote('Could not reach Genfeed. Refresh this tab.', true);
    });
}
