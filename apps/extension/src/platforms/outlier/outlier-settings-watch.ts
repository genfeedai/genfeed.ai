import { EXTENSION_SETTINGS_STORAGE_KEY } from '~theme/theme-storage';
import {
  DEFAULT_OUTLIER_SETTINGS,
  type OutlierSettings,
  readOutlierSettings,
} from './outlier-settings';

/**
 * Follows the outlier choices in the extension's stored settings: reads them
 * once, then again whenever they change. `onChange` runs after each read.
 */
export function watchOutlierSettings(onChange: () => void): {
  current: () => OutlierSettings;
  stop: () => void;
} {
  let stopped = false;
  let changed = false;
  let settings: OutlierSettings = DEFAULT_OUTLIER_SETTINGS;
  const apply = (stored: unknown): void => {
    settings = readOutlierSettings(stored);
    onChange();
  };
  const onStorageChanged = (
    changes: Record<string, chrome.storage.StorageChange>,
    area: string,
  ): void => {
    const change = changes[EXTENSION_SETTINGS_STORAGE_KEY];
    if (area === 'local' && change) {
      changed = true;
      apply(change.newValue);
    }
  };
  chrome.storage.onChanged.addListener(onStorageChanged);
  void chrome.storage.local
    .get(EXTENSION_SETTINGS_STORAGE_KEY)
    .then((result) => {
      if (!stopped && !changed) apply(result[EXTENSION_SETTINGS_STORAGE_KEY]);
    });
  return {
    current: () => settings,
    stop: () => {
      stopped = true;
      chrome.storage?.onChanged.removeListener(onStorageChanged);
    },
  };
}
