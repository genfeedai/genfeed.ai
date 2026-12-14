import process from 'node:process';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** A protection ECS still holds this long after the last renewal, if one fails. */
export const RENDER_PROTECTION_EXPIRES_IN_MINUTES = 30;
/** Renewed well inside its expiry, so a long render stays protected. */
export const RENDER_PROTECTION_RENEW_MS = 10 * 60_000;
const AGENT_REQUEST_TIMEOUT_MS = 5_000;

/** ECS chose this task to stop before it could be protected: render elsewhere. */
export class RenderTaskStoppingError extends Error {
  override readonly name = 'RenderTaskStoppingError';

  constructor() {
    super('The render task is stopping, so the render was not started');
  }
}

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
 * Protection only spares the task from stops decided after it took effect.
 * When the stop won (the task metadata already wants it STOPPED), the render
 * does not start and RenderTaskStoppingError hands the job back to the queue.
 *
 * Renewals run one at a time, and the release waits for the one in flight, so
 * a late renewal cannot protect the idle task again after the release. The
 * expiry bounds a worker that hangs without releasing. When the agent refuses
 * or cannot be reached, the render runs anyway, as it did before protection
 * existed: a task stopped under it leaves the job stalled, and BullMQ hands it
 * to the next task. Off ECS (local, self-hosted) the agent endpoint is absent
 * and renders run unprotected.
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
    let isReleased = false;
    let renewing = Promise.resolve();
    const renewal = setInterval(() => {
      renewing = renewing.then(() =>
        isReleased ? undefined : this.setProtection(agentUri, true),
      );
    }, RENDER_PROTECTION_RENEW_MS);
    try {
      if (await this.isTaskStopping()) {
        throw new RenderTaskStoppingError();
      }
      return await render();
    } finally {
      clearInterval(renewal);
      isReleased = true;
      await renewing;
      await this.setProtection(agentUri, false);
    }
  }

  /** The task metadata endpoint shows a stop ECS already decided on. */
  private async isTaskStopping(): Promise<boolean> {
    const metadataUri = process.env.ECS_CONTAINER_METADATA_URI_V4;
    if (!metadataUri) {
      return false;
    }
    try {
      const response = await fetch(`${metadataUri}/task`, {
        signal: AbortSignal.timeout(AGENT_REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`ECS metadata answered ${response.status}`);
      }
      const task = (await response.json()) as { DesiredStatus?: string };
      return task.DesiredStatus === 'STOPPED';
    } catch (error: unknown) {
      this.logger.warn(
        `Could not read the render task status: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return false;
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
