import type {
  ContentSpecialistRole,
  DesktopCliAgentStartupPhase,
} from '@genfeedai/contracts/desktop';

const AGENT_OUTPUT_LAYOUT_MODE_KEY = 'genfeed:agent:output-layout-mode';

export type AgentOutputLayoutMode = 'board' | 'focus' | 'studio';

export interface PendingAcpPermission {
  commandPreview?: string;
  kind: string;
  options: Array<{ id: string; kind: string; label: string }>;
  requestId: string;
  resolution?: 'allow-always-workspace' | 'allow-once' | 'deny';
  threadId: string | null;
  title: string;
  turnId: string;
}

export interface AgentChatAcpOutputState {
  /**
   * Optional ACP session config overrides (e.g. `{ thought_level: 'high' }`).
   */
  acpConfigValues: Record<string, string>;
  /** Optional model chosen on a draft before the first thread is created. */
  draftRequestedModel: string | null;
  /** Currently focused output group or variant id for chat <-> stage sync. */
  focusedOutputId: string | null;
  /** Active UX layout mode for content generation & variations. */
  outputLayoutMode: AgentOutputLayoutMode;
  /** Current local CLI/ACP launch stage (`launching` → `ready`), or null when idle. */
  desktopStartupPhase: DesktopCliAgentStartupPhase | null;
  /** Pending or recently resolved local ACP permission requests. */
  pendingAcpPermissions: PendingAcpPermission[];
  /** Starred/picked winning variant id per output group id. */
  pinnedVariantIds: Record<string, string>;
  /** Optional content specialist role pinned for the next local Desktop turn. */
  selectedSpecialistRole: ContentSpecialistRole | null;
}

export interface AgentChatAcpOutputActions {
  setAcpConfigValue: (id: string, value: string) => void;
  setDesktopStartupPhase: (phase: DesktopCliAgentStartupPhase | null) => void;
  setDraftRequestedModel: (model: string | null) => void;
  setSelectedSpecialistRole: (role: ContentSpecialistRole | null) => void;
  addPendingAcpPermission: (permission: PendingAcpPermission) => void;
  resolvePendingAcpPermission: (
    requestId: string,
    resolution: 'allow-always-workspace' | 'allow-once' | 'deny',
  ) => void;
  clearTurnAcpPermissions: (turnId: string) => void;
  setOutputLayoutMode: (mode: AgentOutputLayoutMode) => void;
  togglePinnedVariant: (groupId: string, variantId: string) => void;
  setFocusedOutputId: (id: string | null) => void;
}

function readPersistedOutputLayoutMode(): AgentOutputLayoutMode {
  if (typeof window === 'undefined') {
    return 'studio';
  }
  try {
    const raw = window.localStorage.getItem(AGENT_OUTPUT_LAYOUT_MODE_KEY);
    if (raw === 'board' || raw === 'focus' || raw === 'studio') {
      return raw;
    }
  } catch {
    // Ignore restricted storage.
  }
  return 'studio';
}

function persistOutputLayoutMode(mode: AgentOutputLayoutMode): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(AGENT_OUTPUT_LAYOUT_MODE_KEY, mode);
  } catch {
    // Ignore restricted storage.
  }
}

type SetAcpOutputState = (
  partial:
    | Partial<AgentChatAcpOutputState>
    | ((state: AgentChatAcpOutputState) => Partial<AgentChatAcpOutputState>),
) => void;

export function createAgentChatAcpOutputSlice(
  set: SetAcpOutputState,
): AgentChatAcpOutputActions & AgentChatAcpOutputState {
  return {
    acpConfigValues: {},
    addPendingAcpPermission: (permission) =>
      set((state) => ({
        pendingAcpPermissions: [
          ...state.pendingAcpPermissions.filter(
            (item) => item.requestId !== permission.requestId,
          ),
          permission,
        ],
      })),
    clearTurnAcpPermissions: (turnId) =>
      set((state) => ({
        pendingAcpPermissions: state.pendingAcpPermissions.filter(
          (item) => item.turnId !== turnId,
        ),
      })),
    desktopStartupPhase: null,
    draftRequestedModel: null,
    focusedOutputId: null,
    outputLayoutMode: readPersistedOutputLayoutMode(),
    pendingAcpPermissions: [],
    pinnedVariantIds: {},
    resolvePendingAcpPermission: (requestId, resolution) =>
      set((state) => ({
        pendingAcpPermissions: state.pendingAcpPermissions.map((item) =>
          item.requestId === requestId ? { ...item, resolution } : item,
        ),
      })),
    selectedSpecialistRole: null,
    setAcpConfigValue: (id, value) =>
      set((state) => ({
        acpConfigValues: {
          ...state.acpConfigValues,
          [id]: value,
        },
      })),
    setDesktopStartupPhase: (phase) => set({ desktopStartupPhase: phase }),
    setDraftRequestedModel: (model) => set({ draftRequestedModel: model }),
    setFocusedOutputId: (id) => set({ focusedOutputId: id }),
    setOutputLayoutMode: (mode) => {
      persistOutputLayoutMode(mode);
      set({ outputLayoutMode: mode });
    },
    setSelectedSpecialistRole: (role) => set({ selectedSpecialistRole: role }),
    togglePinnedVariant: (groupId, variantId) =>
      set((state) => {
        const next = { ...state.pinnedVariantIds };
        if (next[groupId] === variantId) {
          delete next[groupId];
        } else {
          next[groupId] = variantId;
        }
        return { pinnedVariantIds: next };
      }),
  };
}
