import {
  AGENT_LOCAL_TURN_LIVE_INTERVAL_MS,
  AGENT_LOCAL_TURN_LIVE_MAX_EVENTS,
  AGENT_LOCAL_TURN_LIVE_MAX_TEXT,
} from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import type { DesktopCliAgentEvent } from '@genfeedai/contracts/desktop';
import type {
  AgentLocalTurnLiveEvent,
  IAgentLocalTurnLiveBatch,
  IAgentLocalTurnLiveStart,
  IAgentLocalTurnState,
} from '@genfeedai/contracts/interfaces/ai/agent-external-turn.interface';
import { toPersistedToolCall } from './cli-agent-runtime-request.util';
import { isAccessDenied } from './cli-agent-turn-hold';
import { DesktopCloudResponseError } from './cloud.service';

/** The end of the text that may be the start of a secret still being written. */
const OPEN_SECRET_PATTERN = /(?:\bBearer\s+)?[A-Za-z0-9._~+/=-]*$/i;
/** Longer than any key or token, so one long word cannot hold the text back. */
const MAX_HELD_BACK = 4_096;
/** How long saving the turn waits for a batch already on its way. */
const CLOSE_WAIT_MS = 2_000;

export interface CliAgentLiveFeedClient {
  sendLocalTurnBatch(
    threadId: string,
    turnId: string,
    batch: IAgentLocalTurnLiveBatch,
  ): Promise<IAgentLocalTurnState>;
}

/**
 * Sends what a running turn does to its Genfeed thread in small ordered
 * batches, one at a time, so every client can follow it. It never holds the
 * turn up: a failed batch is sent again with what came after it, and the saved
 * reply is complete whether or not the live view was.
 */
export class CliAgentLiveFeed {
  private batch: IAgentLocalTurnLiveBatch | null = null;
  private events: AgentLocalTurnLiveEvent[] = [];
  private isClosed = false;
  private sending: Promise<void> = Promise.resolve();
  private sequence = 0;
  private start: IAgentLocalTurnLiveStart | null = null;
  private text = '';
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly options: {
      cleanToolText: (value: string) => string;
      client: CliAgentLiveFeedClient;
      fence: number;
      intervalMs?: number;
      onState: (state: IAgentLocalTurnState) => void;
      redactSecrets: (value: string) => string;
      threadId: string;
      turnId: string;
    },
  ) {}

  /** Shows the turn. What it did before this is part of the first batch. */
  open(start: IAgentLocalTurnLiveStart): void {
    this.start = start;
    this.schedule(0);
  }

  push(event: DesktopCliAgentEvent): void {
    if (this.isClosed) return;
    const { cleanToolText } = this.options;
    if (event.type === 'text-delta') {
      this.text += event.text;
    } else if (event.type === 'tool-call-started') {
      this.takeText(true);
      const { argsSummary, id, name } = event.toolCall;
      this.events.push({
        ...(argsSummary ? { argsSummary: cleanToolText(argsSummary) } : {}),
        id,
        name,
        type: 'tool-started',
      });
    } else if (event.type === 'tool-call-finished') {
      this.takeText(true);
      this.events.push({
        ...toPersistedToolCall(event.toolCall, cleanToolText),
        id: event.toolCall.id,
        type: 'tool-finished',
      });
    }
  }

  /** Sends nothing more, and lets a batch on its way land before the reply. */
  async close(): Promise<void> {
    this.isClosed = true;
    if (this.timer) clearTimeout(this.timer);
    let waited: NodeJS.Timeout | undefined;
    await Promise.race([
      this.sending,
      new Promise<void>((resolve) => {
        waited = setTimeout(resolve, CLOSE_WAIT_MS);
      }),
    ]);
    clearTimeout(waited);
  }

  private schedule(
    delay = this.options.intervalMs ?? AGENT_LOCAL_TURN_LIVE_INTERVAL_MS,
  ): void {
    if (this.isClosed) return;
    this.timer = setTimeout(() => {
      this.sending = this.send().then(() => this.schedule());
    }, delay);
  }

  /**
   * Moves finished text into the queue without its secrets. The end stays back
   * until it cannot be part of a key split over two batches; a tool call ends
   * the text before it.
   */
  private takeText(isComplete: boolean): void {
    const heldBack = isComplete
      ? 0
      : (OPEN_SECRET_PATTERN.exec(this.text)?.[0].length ?? 0);
    const end = this.text.length - (heldBack > MAX_HELD_BACK ? 0 : heldBack);
    const text = this.options.redactSecrets(this.text.slice(0, end));
    this.text = this.text.slice(end);
    for (let at = 0; at < text.length; at += AGENT_LOCAL_TURN_LIVE_MAX_TEXT) {
      this.events.push({
        text: text.slice(at, at + AGENT_LOCAL_TURN_LIVE_MAX_TEXT),
        type: 'text',
      });
    }
  }

  private async send(): Promise<void> {
    if (!this.batch) {
      this.takeText(false);
      if (this.events.length === 0 && !this.start) return;
      this.sequence += 1;
      this.batch = {
        events: this.events.splice(0, AGENT_LOCAL_TURN_LIVE_MAX_EVENTS),
        fence: this.options.fence,
        sequence: this.sequence,
        ...(this.start ? { start: this.start } : {}),
      };
      this.start = null;
    }
    const { client, onState, threadId, turnId } = this.options;
    try {
      const state = await client.sendLocalTurnBatch(
        threadId,
        turnId,
        this.batch,
      );
      this.batch = null;
      onState(state);
    } catch (error) {
      // Kept and sent again, unless the server will never take it: one that is
      // older than live views, or that refused the batch.
      const isRefused =
        error instanceof DesktopCloudResponseError &&
        error.status < 500 &&
        error.status !== 429;
      if (isRefused) this.isClosed = true;
      if (isAccessDenied(error))
        onState({ isHeld: false, isStopRequested: false });
    }
  }
}
