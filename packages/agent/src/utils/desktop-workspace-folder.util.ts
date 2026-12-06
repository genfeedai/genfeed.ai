const STORAGE_KEY = 'genfeed.desktop.workspaceFolder';

const PATH_SEPARATOR_PATTERN = /[\\/]/;

const listeners = new Set<() => void>();

/**
 * The project folder the user picked for agent work on this computer. Desktop
 * checks it again and asks for confirmation before a turn uses it, so this is
 * only the user's last choice.
 */
export function readDesktopWorkspaceFolder(): string | null {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

export function writeDesktopWorkspaceFolder(folder: string | null): void {
  try {
    if (folder) {
      globalThis.localStorage?.setItem(STORAGE_KEY, folder);
    } else {
      globalThis.localStorage?.removeItem(STORAGE_KEY);
    }
  } catch {
    // Storage can be unavailable; the choice then lasts until the next turn.
  }

  for (const listener of listeners) {
    listener();
  }
}

export function subscribeDesktopWorkspaceFolder(
  listener: () => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The last path segment, for a short label. */
export function getWorkspaceFolderName(folder: string): string {
  return folder.split(PATH_SEPARATOR_PATTERN).filter(Boolean).pop() ?? folder;
}
