import {
  AGENT_PERMISSION_COMMAND_MAX_LENGTH,
  AGENT_PERMISSION_KIND_MAX_LENGTH,
  AGENT_PERMISSION_TITLE_MAX_LENGTH,
  type AgentPermissionDecision,
} from '@genfeedai/contracts/constants/agent-device.constant';
import type {
  DesktopCliAgentPermissionOutcome,
  IDesktopCliAgentPermissionResponse,
} from '@genfeedai/contracts/desktop';
import type {
  IAgentPermissionAnswer,
  IAgentPermissionRequestInput,
} from '@genfeedai/contracts/interfaces/ai/agent-device.interface';
import type { AcpPermissionPrompt } from './acp/acp-permission-broker';
import { createPermissionTextCleaner } from './cli-agent-outgoing-text.util';

export interface DesktopRemotePermissionsClient {
  closePermissionRequest(credential: string, requestId: string): Promise<void>;
  openPermissionRequest(
    credential: string,
    input: IAgentPermissionRequestInput,
  ): Promise<void>;
}

/** The question shown at this computer, with nothing cut or cleaned. */
export interface DesktopPermissionQuestion {
  command: string | null;
  title: string;
}

export interface DesktopRemotePermissionsOptions {
  /**
   * Asks at this computer. Null when it could not, or when the signal ended the
   * question because it was answered elsewhere.
   */
  askHere: (
    question: DesktopPermissionQuestion,
    signal: AbortSignal,
  ) => Promise<AgentPermissionDecision | null>;
  cloud: DesktopRemotePermissionsClient;
  /** Null while remote control is off or not connected. */
  getCredential: () => string | null;
  homeDir?: string;
  log: (level: 'error' | 'info', message: string) => void;
  respond: (
    response: IDesktopCliAgentPermissionResponse,
  ) =>
    | DesktopCliAgentPermissionOutcome
    | Promise<DesktopCliAgentPermissionOutcome>;
}

interface OpenPrompt {
  isSent: boolean;
  prompt: AcpPermissionPrompt;
  settled: AbortController;
}

export function toRemotePermissionRequest(
  prompt: AcpPermissionPrompt,
  homeDir?: string,
): IAgentPermissionRequestInput {
  const clean = createPermissionTextCleaner({
    folder: prompt.workspaceRoot,
    homeDir,
    redactSecrets: prompt.redactSecrets,
  });
  const title = clean(prompt.title, AGENT_PERMISSION_TITLE_MAX_LENGTH);
  const command =
    prompt.command === null
      ? null
      : clean(prompt.command, AGENT_PERMISSION_COMMAND_MAX_LENGTH);
  return {
    command: command?.text ?? null,
    isAllowableRemotely:
      prompt.canAllowOnce && title.isWhole && (command?.isWhole ?? true),
    kind: prompt.kind.slice(0, AGENT_PERMISSION_KIND_MAX_LENGTH),
    requestId: prompt.requestId,
    threadId: prompt.threadId,
    title: title.text,
    turnId: prompt.turnId,
  };
}

/**
 * Shows what a local agent asks on the member's other clients while remote
 * control is on, and brings their answers back (#14336).
 *
 * The permission broker stays the authority: it holds the waiting call, takes
 * one answer for it and times out by itself. This only carries text there and
 * a single "allow once" or "decline" back. Whatever could not be sent is tried
 * again on the next check-in.
 */
export class DesktopRemotePermissions {
  private readonly prompts = new Map<string, OpenPrompt>();
  /** Requests the server may still show although they ended here. */
  private readonly closing = new Set<string>();
  private sending: Promise<void> = Promise.resolve();

  constructor(private readonly options: DesktopRemotePermissionsOptions) {}

  opened(prompt: AcpPermissionPrompt): void {
    this.prompts.set(prompt.requestId, {
      isSent: false,
      prompt,
      settled: new AbortController(),
    });
    void this.send();
  }

  settled(requestId: string): void {
    const open = this.prompts.get(requestId);
    if (!open) return;
    this.prompts.delete(requestId);
    open.settled.abort();
    if (open.isSent) this.closing.add(requestId);
    void this.send();
  }

  /** For a turn started elsewhere, whose requests no window here shows. */
  async askHere(requestId: string): Promise<void> {
    const open = this.prompts.get(requestId);
    if (!open) return;
    const { command, redactSecrets, title, turnId } = open.prompt;
    const decision = await this.options
      .askHere(
        {
          command: command && redactSecrets(command),
          title: redactSecrets(title),
        },
        open.settled.signal,
      )
      .catch(() => null);
    if (decision) await this.options.respond({ decision, requestId, turnId });
  }

  async answer(answers: readonly IAgentPermissionAnswer[]): Promise<void> {
    for (const { decision, requestId, turnId } of answers) {
      const outcome = await this.options.respond({
        decision,
        requestId,
        turnId,
      });
      this.options.log(
        'info',
        `permission answered from another client outcome=${outcome} turn=${turnId}`,
      );
      if (outcome === 'expired' && !this.prompts.has(requestId))
        this.closing.add(requestId);
    }
  }

  /** Sends what the server does not know yet, one call at a time. */
  send(): Promise<void> {
    this.sending = this.sending.then(() => this.sendAll());
    return this.sending;
  }

  private async sendAll(): Promise<void> {
    const { cloud, getCredential, homeDir, log } = this.options;
    for (const open of [...this.prompts.values()]) {
      const credential = getCredential();
      if (!credential) return;
      if (open.isSent || open.settled.signal.aborted) continue;
      // Set first: a request that ends meanwhile must be closed there too.
      open.isSent = true;
      try {
        await cloud.openPermissionRequest(
          credential,
          toRemotePermissionRequest(open.prompt, homeDir),
        );
      } catch {
        open.isSent = false;
        log('error', `permission request not sent turn=${open.prompt.turnId}`);
      }
    }
    for (const requestId of [...this.closing]) {
      const credential = getCredential();
      if (!credential) return;
      try {
        await cloud.closePermissionRequest(credential, requestId);
        this.closing.delete(requestId);
      } catch {
        log('error', 'a permission request was not closed on the server');
      }
    }
  }
}
