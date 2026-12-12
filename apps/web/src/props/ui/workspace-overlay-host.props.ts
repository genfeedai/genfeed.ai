import type {
  AgentArtifactReference,
  WorkspaceShellOverlayRegistration,
  WorkspaceShellOverlayRequest,
} from '@genfeedai/contracts/interfaces';
import type { ReactNode, RefObject } from 'react';

export interface WorkspaceOverlayHostProps {
  readonly content?: ReactNode;
  readonly fallbackFocusRef: RefObject<HTMLElement | null>;
  readonly isOpen: boolean;
  readonly onDismiss: () => void;
  readonly onSelectLibraryReference?: (
    reference: AgentArtifactReference,
  ) => void;
  readonly overlay: WorkspaceShellOverlayRequest | null;
  readonly registration: WorkspaceShellOverlayRegistration | null;
  readonly returnFocusRef: RefObject<HTMLElement | null>;
}
