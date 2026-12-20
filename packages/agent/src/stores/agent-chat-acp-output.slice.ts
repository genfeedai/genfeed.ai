import type { ModelChoices } from '@genfeedai/contracts/constants';
import type {
  ContentSpecialistRole,
  DesktopCliAgentPermissionOutcome,
  DesktopCliAgentStartupPhase,
} from '@genfeedai/contracts/desktop';

export interface PendingAcpPermission {
  commandPreview?: string;
  kind: string;
  options: Array<{ id: string; kind: string; label: string }>;
  requestId: string;
  /** What Desktop confirmed it did. Unset while the request is open. */
  resolution?: DesktopCliAgentPermissionOutcome;
  threadId: string | null;
  title: string;
  turnId: string;
}

export interface AgentChatAcpOutputState {
  /**
   * Optional session config overrides by runtime key, since two CLIs can use
   * the same option id (e.g. `{ 'local/claude-cli': { thought_level: 'high' } }`).
   */
  acpConfigValues: Record<string, Record<string, string>>;
  /** Picks made before the conversation exists. A type left out is on Auto. */
  draftModelChoices: ModelChoices;
  /** Optional model chosen on a draft before the first thread is created. */
  draftRequestedModel: string | null;
  /** Currently focused output group or variant id for chat <-> stage sync. */
  focusedOutputId: string | null;
  /** Current local CLI/ACP launch stage (`launching` → `ready`), or null when idle. */
  desktopStartupPhase: DesktopCliAgentStartupPhase | null;
  /** Pending or recently resolved local ACP permission requests. */
  pendingAcpPermissions: PendingAcpPermission[];
  /** Optional content specialist role pinned for the next local Desktop turn. */
  selectedSpecialistRole: ContentSpecialistRole | null;
}

export interface AgentChatAcpOutputActions {
  setAcpConfigValue: (runtimeKey: string, id: string, value: string) => void;
  setDesktopStartupPhase: (phase: DesktopCliAgentStartupPhase | null) => void;
  setDraftModelChoices: (modelChoices: ModelChoices) => void;
  setDraftRequestedModel: (model: string | null) => void;
  setSelectedSpecialistRole: (role: ContentSpecialistRole | null) => void;
  addPendingAcpPermission: (permission: PendingAcpPermission) => void;
  resolvePendingAcpPermission: (
    requestId: string,
    resolution: DesktopCliAgentPermissionOutcome,
  ) => void;
  clearTurnAcpPermissions: (turnId: string) => void;
  setFocusedOutputId: (id: string | null) => void;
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
    draftModelChoices: {},
    draftRequestedModel: null,
    focusedOutputId: null,
    pendingAcpPermissions: [],
    resolvePendingAcpPermission: (requestId, resolution) =>
      set((state) => ({
        pendingAcpPermissions: state.pendingAcpPermissions.map((item) =>
          item.requestId === requestId ? { ...item, resolution } : item,
        ),
      })),
    selectedSpecialistRole: null,
    setAcpConfigValue: (runtimeKey, id, value) =>
      set((state) => ({
        acpConfigValues: {
          ...state.acpConfigValues,
          [runtimeKey]: { ...state.acpConfigValues[runtimeKey], [id]: value },
        },
      })),
    setDesktopStartupPhase: (phase) => set({ desktopStartupPhase: phase }),
    setDraftModelChoices: (modelChoices) =>
      set({ draftModelChoices: modelChoices }),
    setDraftRequestedModel: (model) => set({ draftRequestedModel: model }),
    setFocusedOutputId: (id) => set({ focusedOutputId: id }),
    setSelectedSpecialistRole: (role) => set({ selectedSpecialistRole: role }),
  };
}
