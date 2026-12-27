import type {
  DesktopCliAgentEvent,
  IDesktopCliAgentTurnRequest,
} from '@genfeedai/contracts/desktop';
import type { CliAgentGateway } from './cli-agent-gateway.util';
import type { CliAgentLiveFeed } from './cli-agent-live-feed';
import type { DesktopCliAgentRuntimeDefinition } from './cli-agent-runtime.constants';
import type { CliAgentTurnCards } from './cli-agent-turn-cards';
import type { CliAgentTurnHold } from './cli-agent-turn-hold';

/** A turn still loading or creating its Genfeed thread (no process yet). */
export interface PendingCliTurn {
  isCancelled: boolean;
}

export interface ActiveCliTurn {
  /** Cleans what a tool call says before it leaves the computer. */
  cleanToolText: (value: string) => string;
  isCurrent: () => boolean;
  cancel: (reason: 'cancelled' | 'timeout') => void;
  cards: CliAgentTurnCards;
  emit: (event: DesktopCliAgentEvent) => void;
  /** Structured MCP outputs intercepted inline by the local gateway. */
  gatewayHandle: CliAgentGateway;
  hold: CliAgentTurnHold;
  idleTimer: NodeJS.Timeout | null;
  liveFeed: CliAgentLiveFeed;
  isFinished: boolean;
  request: IDesktopCliAgentTurnRequest;
  runtime: DesktopCliAgentRuntimeDefinition;
  startedAt: string;
  threadId: string;
  turnTimer: NodeJS.Timeout | null;
}
