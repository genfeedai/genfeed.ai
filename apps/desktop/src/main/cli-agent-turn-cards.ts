import type { DesktopCliAgentEvent } from '@genfeedai/contracts/desktop';
import type { AgentUiAction } from '@genfeedai/contracts/interfaces/ai/agent-ui-action.interface';

export interface CliAgentTurnCardsClient {
  /** The cards the server kept for the tools this turn has run so far. */
  getLocalTurnCards(threadId: string, turnId: string): Promise<AgentUiAction[]>;
}

interface CliAgentTurnCardsOptions {
  client: CliAgentTurnCardsClient;
  emit: (event: DesktopCliAgentEvent) => void;
  /** How long the last read may hold up saving the reply. */
  finalReadBudgetMs: number;
  isCurrent: () => boolean;
  log?: (level: 'error' | 'info', message: string) => void;
  redactSecrets: (value: string) => string;
  threadId: string;
  turnId: string;
}

/** Shows the cards the server keeps for a running turn while it runs. */
export class CliAgentTurnCards {
  /** Reads run one after another, so the list only grows. */
  private reads: Promise<void> = Promise.resolve();
  private isReadQueued = false;
  private isLastReadOk = true;
  /** Cards the renderer already has. */
  private sentCount = 0;

  constructor(private readonly options: CliAgentTurnCardsOptions) {}

  /**
   * A read already waiting behind the running one will see everything kept so
   * far, so a burst of finished tools queues one read, not one each.
   */
  queueRead(): Promise<void> {
    if (this.isReadQueued) {
      return this.reads;
    }
    this.isReadQueued = true;
    this.reads = this.reads.then(() => {
      this.isReadQueued = false;
      return this.read();
    });
    return this.reads;
  }

  /**
   * The last read before the reply is saved, which clears the kept cards. A
   * failed read is tried once more, and the whole wait is bounded so a stalled
   * cards endpoint never holds the turn or its Stop button.
   */
  async readFinal(): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const budget = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, this.options.finalReadBudgetMs);
    });
    let isDrained = false;
    const drain = (async () => {
      await this.queueRead();
      if (!this.isLastReadOk) {
        await this.queueRead();
      }
      isDrained = true;
    })();
    try {
      await Promise.race([drain, budget]);
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (!isDrained || !this.isLastReadOk) {
      this.options.log?.(
        'error',
        `cli agent turn cards may be missing from the live view thread=${this.options.threadId}; they are saved with the reply`,
      );
    }
  }

  private async read(): Promise<void> {
    const { client, emit, isCurrent, log, redactSecrets, threadId, turnId } =
      this.options;
    if (!isCurrent()) return;
    try {
      const uiActions = await client.getLocalTurnCards(threadId, turnId);
      this.isLastReadOk = true;
      if (uiActions.length > this.sentCount) {
        this.sentCount = uiActions.length;
        emit({ type: 'cards', uiActions });
      }
    } catch (error) {
      this.isLastReadOk = false;
      // The cards are saved with the reply either way; a missed live read
      // only delays them.
      log?.(
        'error',
        `cli agent turn cards could not be read thread=${threadId}: ${
          error instanceof Error ? redactSecrets(error.message) : 'failed'
        }`,
      );
    }
  }
}
