import { readAgentThreadModelChoices } from '@api/collections/agent-threads/utils/agent-thread-model-choices.util';
import { ModelRegistrationService } from '@api/collections/models/services/model-registration.service';
import { RetiredModelException } from '@api/helpers/exceptions/retired-model/retired-model.exception';
import { scopedWhere } from '@api/index';
import type { GenerationChoiceRequest } from '@api/services/router/interfaces/router.interfaces';
import { RouterService } from '@api/services/router/router.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  canWriteText,
  type GenerationChoiceType,
  isWritingChoiceType,
  resolveWritingChoiceModelKey,
} from '@genfeedai/contracts/constants';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

export type ConversationModelScope = Omit<
  GenerationChoiceRequest,
  'organizationId'
> & {
  organizationId?: string | null;
  /** Omitted for work outside a conversation, which has no picks. */
  threadId?: string | null;
};

/**
 * The model picked in a conversation for a type of content (#13925). It comes
 * ahead of every saved default and reaches no other conversation. A choice such
 * as Draft or HD runs the model Genfeed recommends for it today; an exact model
 * stays the one that was picked. A retired model stops the run instead of being
 * swapped for another.
 */
@Traced()
@Injectable()
export class ConversationModelChoiceService {
  constructor(
    private readonly routerService: RouterService,
    private readonly prisma: PrismaService,
    private readonly modelRegistrationService: ModelRegistrationService,
  ) {}

  async find(
    type: GenerationChoiceType,
    { organizationId, threadId, ...request }: ConversationModelScope,
  ): Promise<string | undefined> {
    if (!organizationId || !threadId) return undefined;
    const thread = await this.prisma.agentThread.findFirst({
      select: { config: true },
      where: scopedWhere(organizationId, { id: threadId }),
    });
    const selection = readAgentThreadModelChoices(thread?.config)[type];
    if (!selection) return undefined;

    if (selection.choiceId) {
      return isWritingChoiceType(type)
        ? resolveWritingChoiceModelKey(selection.choiceId)
        : this.routerService.resolveGenerationChoice(type, selection.choiceId, {
            ...request,
            organizationId,
          });
    }
    return this.findExactModel(
      selection.modelKey,
      organizationId,
      request.eligibleModelKeys,
      isWritingChoiceType(type) || type === 'conversation',
    );
  }

  private async findExactModel(
    key: string,
    organizationId: string,
    eligibleModelKeys?: readonly string[],
    isTextChoice = false,
  ): Promise<string | undefined> {
    try {
      const model = await this.modelRegistrationService.validateModelForOrg(
        key,
        organizationId,
      );
      if (isTextChoice && model && !canWriteText(model)) return undefined;
    } catch (error: unknown) {
      if (
        !(error instanceof RetiredModelException) &&
        (error instanceof BadRequestException ||
          error instanceof ForbiddenException)
      ) {
        return undefined;
      }
      throw error;
    }
    return eligibleModelKeys?.includes(key) === false ? undefined : key;
  }
}
