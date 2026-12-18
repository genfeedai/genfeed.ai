import { isGenfeedAuthUrl } from '~services/environment.service';
import { logger } from '~utils/logger.util';

export async function notifyAuthTabUpdate(
  _tabId: number,
  change: chrome.tabs.OnUpdatedInfo,
  tab: chrome.tabs.Tab,
): Promise<void> {
  if (change.status !== 'complete' || !tab.url || !isGenfeedAuthUrl(tab.url))
    return;
  try {
    await chrome.runtime.sendMessage({ event: 'checkAuth' });
  } catch (error) {
    // A closed popup or panel loads auth on next open.
    if (
      error instanceof Error &&
      error.message.includes('Receiving end does not exist')
    )
      return;
    logger.error('Failed to notify extension about auth change', error);
  }
}
