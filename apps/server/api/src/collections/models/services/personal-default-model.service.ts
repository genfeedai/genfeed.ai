import { ModelRegistrationService } from '@api/collections/models/services/model-registration.service';
import { RetiredModelException } from '@api/helpers/exceptions/retired-model/retired-model.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { isSavedChoice } from '@genfeedai/contracts/constants';
import type { Setting } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

const PERSONAL_DEFAULT_FIELDS = {
  defaultCopywritingModel: true,
  defaultImageEditModel: true,
  defaultImageModel: true,
  defaultImageToVideoModel: true,
  defaultMusicModel: true,
  defaultRewritingModel: true,
  defaultVideoModel: true,
  defaultVoiceModel: true,
} as const satisfies Partial<Record<keyof Setting, true>>;

export type PersonalDefaultModelField = keyof typeof PERSONAL_DEFAULT_FIELDS;

export interface PersonalDefaultModelScope {
  organizationId?: string | null;
  /** Omitted for scheduled and shared work, which follows no one's own default. */
  userId?: string | null;
}

/**
 * A member's own default model for a content task (#13313), when the
 * organization they work in lets them use it. The setting follows the member
 * into every organization, so a model that is private to another one, or that
 * this one turned off, is passed over for the brand's or organization's default.
 * A retired model stops the run instead: it is never swapped for another.
 */
@Traced()
@Injectable()
export class PersonalDefaultModelService {
  constructor(
    private readonly modelRegistrationService: ModelRegistrationService,
    private readonly prisma: PrismaService,
  ) {}

  async find(
    field: PersonalDefaultModelField,
    { organizationId, userId }: PersonalDefaultModelScope,
  ): Promise<string | undefined> {
    if (!organizationId || !userId) return undefined;
    const setting = await this.prisma.setting.findFirst({
      select: PERSONAL_DEFAULT_FIELDS,
      where: { isDeleted: false, userId },
    });
    const key = setting?.[field]?.trim();
    if (!key) return undefined;
    // A result such as HD names no model yet: the caller turns it into one this
    // organization can use.
    if (isSavedChoice(key)) return key;

    try {
      await this.modelRegistrationService.validateModelForOrg(
        key,
        organizationId,
      );
      return key;
    } catch (error: unknown) {
      if (error instanceof RetiredModelException) throw error;
      if (
        error instanceof BadRequestException ||
        error instanceof ForbiddenException
      ) {
        return undefined;
      }
      throw error;
    }
  }
}
