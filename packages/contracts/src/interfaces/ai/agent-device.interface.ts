import type { AgentRemoteMessageRefusal } from '../../constants/agent-device.constant';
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
  /** False for a runtime that may ask something only the computer can answer. */
  isRemoteRuntime: boolean;
  /** Null when the thread has not run on a computer that is still registered. */
  computer: IAgentDevice | null;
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
}

/** What became of a message sent to a computer. */
export type IAgentRemoteMessageState =
  | { refusal: AgentRemoteMessageRefusal; status: 'refused' }
  | { status: 'started' | 'waiting' };
