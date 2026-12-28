import type {
  SidePanelAppTab,
  SidePanelScopeState,
} from '@genfeedai/props/ui/side-panel.props';

export const SIDE_PANEL_STORAGE_KEY = 'genfeed:side-panel:v1';

export const SIDE_PANEL_APP_TABS: readonly SidePanelAppTab[] = [
  'chat',
  'assets',
  'references',
  'post',
  'storyboard',
  'workflow-runs',
  'notifications',
];

export type SidePanelStates = Readonly<Record<string, SidePanelScopeState>>;

function isAppTab(value: unknown): value is SidePanelAppTab {
  return SIDE_PANEL_APP_TABS.some((tab) => tab === value);
}

function parseScopeState(value: unknown): SidePanelScopeState | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const { activeTab, isOpen, tabs } = value as Record<string, unknown>;
  const openTabs = Array.isArray(tabs)
    ? [...new Set(tabs)].filter(isAppTab)
    : [];

  return {
    activeTab:
      isAppTab(activeTab) && openTabs.includes(activeTab) ? activeTab : null,
    isOpen: isOpen === true,
    tabs: openTabs,
  };
}

/** The open tabs of every organization and brand used in this browser. */
export function readSidePanelStates(): SidePanelStates {
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(SIDE_PANEL_STORAGE_KEY) ?? '{}',
    );
    if (!stored || typeof stored !== 'object') {
      return {};
    }
    return Object.fromEntries(
      Object.entries(stored).flatMap(([scopeKey, value]) => {
        const state = parseScopeState(value);
        return state ? [[scopeKey, state]] : [];
      }),
    );
  } catch {
    return {};
  }
}

export function writeSidePanelStates(states: SidePanelStates): void {
  try {
    window.localStorage.setItem(SIDE_PANEL_STORAGE_KEY, JSON.stringify(states));
  } catch {
    // Storage can be blocked (private windows); the panel still works per tab.
  }
}
