/**
 * Hands over generated media a page could not take. The browser blocks a tab
 * the page opens a minute after the click, and a page's own blob URL cannot be
 * opened from here, so a link opens in a tab and a file is downloaded.
 */
export type GeneratedMedia =
  | { dataUrl: string; filename: string }
  | { url: string };

export const GENERATED_MEDIA_EVENT = 'openGeneratedMedia';

export async function openGeneratedMedia(media: GeneratedMedia): Promise<void> {
  if ('url' in media) {
    if (new URL(media.url).protocol !== 'https:')
      throw new Error('The generated media has no safe link');
    await chrome.tabs.create({ url: media.url });
    return;
  }
  if (!media.dataUrl.startsWith('data:'))
    throw new Error('The generated media is not a file');
  await chrome.downloads.download({
    filename: media.filename,
    url: media.dataUrl,
  });
}

/** Answers the page's request to take over a file. False for any other message. */
export function handleGeneratedMediaMessage(
  request: { event?: string; media?: GeneratedMedia },
  sendResponse: (response: { error?: string; success: boolean }) => void,
): boolean {
  if (request.event !== GENERATED_MEDIA_EVENT || !request.media) return false;
  openGeneratedMedia(request.media)
    .then(() => sendResponse({ success: true }))
    .catch((error: unknown) =>
      sendResponse({
        error: error instanceof Error ? error.message : 'Could not open it',
        success: false,
      }),
    );
  return true;
}
