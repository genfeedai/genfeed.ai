import { showToast } from '~platforms/ui/toast';

export async function openPostShortcut(
  event: 'SHORTCUT_REPLY' | 'SHORTCUT_REMIX',
  payload: { author: string; content: string; platform?: string; url: string },
): Promise<void> {
  const fallback =
    event === 'SHORTCUT_REPLY'
      ? 'Could not open the reply composer'
      : 'Could not open Remix';
  try {
    const result = await chrome.runtime.sendMessage({ event, payload });
    if (!result?.success) showToast(result?.error || fallback, true);
  } catch {
    showToast(fallback, true);
  }
}
