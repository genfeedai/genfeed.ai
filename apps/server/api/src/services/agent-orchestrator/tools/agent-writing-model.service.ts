import { interactiveUserId } from '@api/services/agent-orchestrator/tools/agent-media-model.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { ConversationModelChoiceService } from '@api/services/router/conversation-model-choice.service';
import { TextTaskModelService } from '@api/services/text-task-model/text-task-model.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

type ArticleModelRequest = {
  brandId: string;
  organizationId: string;
  picked: string | undefined;
};

/** Which model the agent's writing tools run in this conversation. */
@Traced()
@Injectable()
export class AgentWritingModelService {
  constructor(
    private readonly conversationModelChoice: ConversationModelChoiceService,
    private readonly textTaskModel: TextTaskModelService,
  ) {}

  /** The model picked in this conversation for posts and other short copy. */
  pickedForPost(ctx: ToolExecutionContext): Promise<string | undefined> {
    return this.conversationModelChoice.find('post', ctx);
  }

  /**
   * The model for long-form writing: the one picked for this run, else the one
   * picked in the conversation, else the member's own writing default.
   */
  async pickedForLongForm(
    ctx: ToolExecutionContext,
  ): Promise<string | undefined> {
    return (
      ctx.generationModelOverride ??
      (await this.conversationModelChoice.find('article', ctx)) ??
      (await this.textTaskModel.personalDefault('copywriting', {
        organizationId: ctx.organizationId,
        userId: interactiveUserId(ctx),
      }))
    );
  }

  /** The model an article runs: the picked one, else the saved default. */
  resolveForArticle({
    brandId,
    organizationId,
    picked,
  }: ArticleModelRequest): Promise<string> {
    return this.textTaskModel.resolve('copywriting', {
      brandId,
      explicit: picked,
      organizationId,
    });
  }
}
