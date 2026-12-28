import { AgentCodedMotionAvailabilityService } from '@api/services/agent-orchestrator/agent-coded-motion-availability.service';
import { codeRenderedMotionVideoError } from '@api/services/agent-orchestrator/tools/agent-code-rendered-motion-guard.util';
import { avatarRenderOptions } from '@api/services/agent-orchestrator/tools/agent-identity-avatar-body.util';
import { AgentMediaAssetGenerationService } from '@api/services/agent-orchestrator/tools/agent-media-asset-generation.service';
import { AgentMediaTextGenerationService } from '@api/services/agent-orchestrator/tools/agent-media-text-generation.service';
import { AgentMediaTransformService } from '@api/services/agent-orchestrator/tools/agent-media-transform.service';
import { AgentMediaTurboRunService } from '@api/services/agent-orchestrator/tools/agent-media-turbo-run.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { AgentVideoPieceGateService } from '@api/services/agent-orchestrator/tools/agent-video-piece-gate.service';
import { idempotencySourceActionId } from '@api/services/agent-orchestrator/tools/media-generation-idempotency.util';
import { VideoLengthGateService } from '@api/services/router/video-length-gate.service';
import {
  findInapplicableMediaGenerationParameters,
  isMediaGenerationType,
  MEDIA_GENERATION_TYPES,
  type MediaGenerationType,
} from '@genfeedai/actions';
import type {
  AgentToolResult,
  ScriptCheck,
} from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/**
 * Tags a `generate` result with its asset kind so MCP cards and clients can
 * render the right player without guessing from the shared tool name.
 */
function withMediaKind(
  result: AgentToolResult,
  type: MediaGenerationType,
): AgentToolResult {
  const data = result.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return result;
  if ('kind' in data) return result;
  // An avatar render is a video asset; clients play it like any other clip.
  return {
    ...result,
    data: { ...data, kind: type === 'avatar' ? 'video' : type },
  };
}

/**
 * Stable media-tool facade. Each tool family has one bounded runtime owner so
 * provider payloads, text resources, and batch accounting evolve separately.
 */
@Traced()
@Injectable()
export class AgentMediaGenerationToolHandler {
  constructor(
    private readonly textGeneration: AgentMediaTextGenerationService,
    private readonly assetGeneration: AgentMediaAssetGenerationService,
    private readonly turboRun: AgentMediaTurboRunService,
    private readonly transform: AgentMediaTransformService,
    private readonly videoPiece: AgentVideoPieceGateService,
    private readonly videoLength: VideoLengthGateService,
    private readonly codedMotionAvailability: AgentCodedMotionAvailabilityService,
  ) {}

  async aiAction(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    return this.textGeneration.aiAction(params, ctx);
  }

  async generateContent(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    return this.textGeneration.generateContent(params, ctx);
  }

  async refineText(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    return this.textGeneration.refineText(params, ctx);
  }

  async generateReplyVariants(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    return this.textGeneration.generateReplyVariants(params, ctx);
  }

  /**
   * `generate` routes by `type` to the per-kind runtime. Voice and music
   * runtimes read the spoken or described text from `text`, so `prompt` is
   * mapped there; every other accepted field passes through unchanged.
   */
  async generate(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const { type, idempotencyKey, ...rest } = params;
    if (!isMediaGenerationType(type)) {
      return {
        creditsUsed: 0,
        error: `type must be one of: ${MEDIA_GENERATION_TYPES.join(', ')}`,
        success: false,
      };
    }
    const inapplicable = findInapplicableMediaGenerationParameters(
      type,
      params,
    );
    if (inapplicable.length > 0) {
      return {
        creditsUsed: 0,
        error: `${inapplicable.join(', ')} ${inapplicable.length === 1 ? 'does' : 'do'} not apply to type ${type}`,
        success: false,
      };
    }
    const prompt = typeof rest.prompt === 'string' ? rest.prompt.trim() : '';
    if (
      !prompt &&
      !(type === 'avatar' && rest.audioIngredientId !== undefined)
    ) {
      return { creditsUsed: 0, error: 'prompt is required', success: false };
    }

    const motionError =
      type === 'video'
        ? await codeRenderedMotionVideoError(
            prompt,
            ctx,
            this.codedMotionAvailability,
          )
        : null;
    if (motionError) {
      return motionError;
    }

    const lengthRefusal =
      type === 'video' ? await this.videoLength.refusal(rest, ctx) : null;
    if (lengthRefusal) {
      return lengthRefusal;
    }

    // A further clip of a multi-clip video needs an approved shot plan, and
    // is refused here, before any hold (#12700).
    const pieceRefusal =
      type === 'video' ? await this.videoPiece.refusal(rest, ctx) : null;
    if (pieceRefusal) {
      return pieceRefusal;
    }

    // A retry that repeats the key finds the job the first call created
    // instead of billing a second one. The Agent's own action id wins.
    const sourceActionId =
      ctx.sourceActionId ??
      idempotencySourceActionId(ctx.organizationId, idempotencyKey);
    const result = await this.generateByType(
      type,
      rest,
      prompt,
      sourceActionId ? { ...ctx, sourceActionId } : ctx,
    );
    if (type === 'video' && result.success) {
      await this.videoPiece.record(rest, ctx);
    }
    return withMediaKind(result, type);
  }

  private generateByType(
    type: MediaGenerationType,
    rest: Record<string, unknown>,
    prompt: string,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    switch (type) {
      case 'image':
        return this.assetGeneration.generateImage(rest, ctx);
      case 'video':
        return this.assetGeneration.generateVideo(rest, ctx);
      case 'voice': {
        const { prompt: _prompt, ...voice } = rest;
        return this.assetGeneration.generateVoice(
          { ...voice, text: prompt },
          ctx,
        );
      }
      case 'avatar': {
        if (rest.audioIngredientId !== undefined)
          return this.generateAsIdentity(rest, ctx);
        const { isVerbatim, prompt: _prompt, ...avatar } = rest;
        return this.generateAsIdentity(
          {
            ...avatar,
            ...(isVerbatim === true ? { text: prompt } : { topic: prompt }),
          },
          ctx,
        );
      }
      case 'music': {
        const { prompt: _prompt, ...music } = rest;
        return this.assetGeneration.generateMusic(
          { ...music, text: prompt },
          ctx,
        );
      }
    }
  }

  async transformMedia(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    return this.transform.transformMedia(params, ctx);
  }

  async generateTurboContent(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    return this.turboRun.generateTurboContent(params, ctx);
  }

  /**
   * Words the user supplied are spoken verbatim. With only a topic, the script
   * is written against the composed brand brief (the same path as
   * `generate_content` with type script), then spoken. Its text credits are
   * charged there, ahead of the avatar render.
   */
  async generateAsIdentity(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const options = avatarRenderOptions.safeParse(params);
    if (!options.success) {
      const issue = options.error.issues[0];
      return {
        creditsUsed: 0,
        error: `Invalid avatar ${issue.path.join('.')}: ${issue.message}`,
        success: false,
      };
    }
    if (options.data.audioIngredientId) {
      if (
        ['voiceId', 'isVerbatim', 'prompt', 'topic', 'text'].some(
          (key) => params[key] !== undefined,
        )
      ) {
        return {
          creditsUsed: 0,
          error:
            'Use audioIngredientId without voiceId, prompt, isVerbatim, text or topic.',
          success: false,
        };
      }
      return this.assetGeneration.generateAsIdentity(params, ctx);
    }
    const topic = typeof params.topic === 'string' ? params.topic.trim() : '';
    if (typeof params.text === 'string' && params.text.trim()) {
      return this.assetGeneration.generateAsIdentity(params, ctx);
    }
    if (!topic) {
      return {
        creditsUsed: 0,
        error: 'text or topic is required',
        success: false,
      };
    }

    const script = await this.textGeneration.generateContent(
      { ...params, topic, type: 'script' },
      ctx,
    );
    const text =
      script.success && typeof script.data?.content === 'string'
        ? script.data.content.trim()
        : '';
    if (!text) {
      return script.success
        ? {
            creditsUsed: script.creditsUsed,
            error: 'The script came back empty. Please retry.',
            success: false,
          }
        : script;
    }

    const check = script.data?.check as ScriptCheck | undefined;
    if (check?.state === 'failed') {
      return {
        ...script,
        error: `The script did not pass the check, so no video was made. ${check.failures
          .map(({ detail }) => detail)
          .join(
            ' ',
          )} Show the script and these reasons. To go on, call again with the edited script, or this one as it is, as text.`,
        success: false,
      };
    }

    const avatar = await this.assetGeneration.generateAsIdentity(
      { ...params, text },
      ctx,
    );
    return {
      ...avatar,
      creditsUsed: (avatar.creditsUsed ?? 0) + (script.creditsUsed ?? 0),
    };
  }
}
