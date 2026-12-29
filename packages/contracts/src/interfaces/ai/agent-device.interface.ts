import type {
  AgentPermissionDecision,
  AgentRemoteMessageRefusal,
} from '../../constants/agent-device.constant';
import type { AgentExternalRuntimeKey } from '../../constants/agent-external-runtime.constant';

/** A computer the member runs local agents on. */
export interface IAgentDevice {
  createdAt: string;
  id: string;
  isOnline: boolean;
  /** The member lets their other clients send messages to it. */
  isRemoteControlOn: boolean;
  lastSeenAt: string;
  name: string;
}

/** The computer a thread runs on, as its owner sees it from another client. */
export interface IAgentThreadComputer {
  /** Null when the thread has not run on a computer that is still registered. */
  computer: IAgentDevice | null;
  /** What the agent running there asks right now. Empty while control is off. */
  permissionRequests: IAgentPermissionRequest[];
}

interface IAgentPermissionQuestion {
  /** Null when there is nothing to show but the title. */
  command: string | null;
  /**
   * False when the text shown here is not all of it: cut, or with a secret
   * taken out. It can then only be allowed at the computer.
   */
  isAllowableRemotely: boolean;
  kind: string;
  requestId: string;
  title: string;
}

/** A local agent asks before it runs something on the member's computer. */
export interface IAgentPermissionRequest extends IAgentPermissionQuestion {
  /** A sign-in is required before the member can allow this request. */
  requiresSignIn?: boolean;
  /** The member's answer, on its way to the computer. */
  decision: AgentPermissionDecision | null;
}

/** What Desktop sends about a request. Folder and home names are taken out. */
export interface IAgentPermissionRequestInput extends IAgentPermissionQuestion {
  threadId: string;
  turnId: string;
}

export interface IAgentPermissionAnswer {
  decision: AgentPermissionDecision;
  requestId: string;
  turnId: string;
}

/** Whether an answer reached a request that was still waiting for one. */
export interface IAgentPermissionAnswerResult {
  /** A sign-in is required before the member can allow this request. */
  requiresSignIn?: boolean;
  isAccepted: boolean;
}

/** Desktop asks for a credential to collect messages with. */
export interface IAgentRemoteControlSessionInput {
  deviceName: string;
  installKey: string;
  /** The member just turned remote control on at this computer. */
  isTurningOn: boolean;
}

export type IAgentRemoteControlSession =
  | { credential: string; deviceId: string; expiresAt: string; isOn: true }
  /** Turned off from another client. */
  | { isOn: false };

/** One message for the computer to run as a turn. */
export interface IAgentRemoteMessage {
  message: string;
  model: string | null;
  runtimeKey: AgentExternalRuntimeKey;
  threadId: string;
  turnId: string;
}

export interface IAgentDeviceCheckIn {
  /** False when the credential ran out or remote control was turned off. */
  isAccepted: boolean;
  messages: IAgentRemoteMessage[];
  /** Repeated until the computer closes the request. Older servers omit it. */
  permissionAnswers?: IAgentPermissionAnswer[];
}

/** What became of a message sent to a computer. */
export type IAgentRemoteMessageState =
  | { refusal: AgentRemoteMessageRefusal; status: 'refused' }
  | { status: 'started' | 'waiting' };
