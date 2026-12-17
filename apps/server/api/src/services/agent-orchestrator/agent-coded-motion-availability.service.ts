import { VisualProjectRendererClientService } from '@api/collections/visual-projects/services/visual-project-renderer-client.service';
import { isCodeRenderedMotionPrompt } from '@genfeedai/contracts';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const CACHE_TTL_MS = 30_000;

/**
 * Whether the agent may offer coded motion. The renderer's health check is a
 * network call, so it runs only for turns about coded motion and is cached for
 * the whole process. Every other turn reads the renderer's configuration, which
 * costs nothing and already rules out a renderer that was never provisioned.
 */
@Traced()
@Injectable()
export class AgentCodedMotionAvailabilityService {
  private lastCheck?: { checkedAt: number; isAvailable: boolean };
  private pendingCheck?: Promise<boolean>;

  constructor(private readonly renderer: VisualProjectRendererClientService) {}

  /**
   * @param turnTexts what the turn is about: its request and recent messages,
   * so a short follow-up ("yes, go ahead") still counts as a motion turn.
   */
  async isAvailableForTurn(
    turnTexts: Array<string | null | undefined>,
  ): Promise<boolean> {
    return turnTexts.some((text) => isCodeRenderedMotionPrompt(text))
      ? this.isAvailable()
      : this.isConfigured() && (this.readFreshCheck() ?? true);
  }

  async isAvailable(): Promise<boolean> {
    if (!this.isConfigured()) {
      return false;
    }
    const fresh = this.readFreshCheck();
    if (fresh !== undefined) {
      return fresh;
    }
    this.pendingCheck ??= this.check().finally(() => {
      this.pendingCheck = undefined;
    });
    return this.pendingCheck;
  }

  private async check(): Promise<boolean> {
    const isAvailable = await this.renderer.availability().then(
      (availability) => availability.isAvailable,
      () => false,
    );
    this.lastCheck = { checkedAt: Date.now(), isAvailable };
    return isAvailable;
  }

  private readFreshCheck(): boolean | undefined {
    return this.lastCheck &&
      Date.now() - this.lastCheck.checkedAt < CACHE_TTL_MS
      ? this.lastCheck.isAvailable
      : undefined;
  }

  private isConfigured(): boolean {
    try {
      this.renderer.configuration();
      return true;
    } catch {
      return false;
    }
  }
}
