import process from 'node:process';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** A protection ECS still holds this long after the last renewal, if one fails. */
export const RENDER_PROTECTION_EXPIRES_IN_MINUTES = 30;
/** Renewed well inside its expiry, so a long render stays protected. */
export const RENDER_PROTECTION_RENEW_MS = 10 * 60_000;
const AGENT_REQUEST_TIMEOUT_MS = 5_000;

/**
 * Keeps ECS from stopping this task while an editor render runs.
 *
 * The render service scales to zero after ten idle backlog samples
 * (infra/tofu/hosted-saas/editor-render.tf). A job can start after the last
 * idle sample and before the stop lands. ECS does not stop a protected task
 * for scale-in or a deployment, so the task holds protection for the whole
 * render, renews it while the render runs, and releases it once the render
 * ends, which lets the pending stop take the idle task to zero.
 *
 * The expiry bounds a worker that hangs without releasing. When the agent
 * refuses or cannot be reached, the render runs anyway, as it did before
 * protection existed: a task stopped under it leaves the job stalled, and
 * BullMQ hands it to the next task. Off ECS (local, self-hosted) the agent
 * endpoint is absent and renders run unprotected.
 */
@Injectable()
@Traced()
export class RenderTaskProtectionService {
  constructor(private readonly logger: LoggerService) {}

  async whileRendering<T>(render: () => Promise<T>): Promise<T> {
    const agentUri = process.env.ECS_AGENT_URI;
    if (!agentUri) {
      return await render();
    }

    await this.setProtection(agentUri, true);
    const renewal = setInterval(() => {
      void this.setProtection(agentUri, true);
    }, RENDER_PROTECTION_RENEW_MS);
    try {
      return await render();
    } finally {
      clearInterval(renewal);
      await this.setProtection(agentUri, false);
    }
  }

  private async setProtection(
    agentUri: string,
    enabled: boolean,
  ): Promise<void> {
    try {
      const response = await fetch(`${agentUri}/task-protection/v1/state`, {
        body: JSON.stringify(
          enabled
            ? {
                ExpiresInMinutes: RENDER_PROTECTION_EXPIRES_IN_MINUTES,
                ProtectionEnabled: true,
              }
            : { ProtectionEnabled: false },
        ),
        headers: { 'Content-Type': 'application/json' },
        method: 'PUT',
        signal: AbortSignal.timeout(AGENT_REQUEST_TIMEOUT_MS),
      });
      const result = (await response.json().catch(() => ({}))) as {
        error?: { Message?: string };
        failure?: { Reason?: string };
        protection?: unknown;
      };
      if (!response.ok || !result.protection) {
        throw new Error(
          result.failure?.Reason ??
            result.error?.Message ??
            `ECS agent answered ${response.status}`,
        );
      }
    } catch (error: unknown) {
      this.logger.warn(
        `Could not ${enabled ? 'protect' : 'release'} the render task: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
