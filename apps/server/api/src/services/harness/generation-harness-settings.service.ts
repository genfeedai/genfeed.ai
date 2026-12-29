import { isActiveManager } from '@api/collections/workflows/utils/scheduled-run-actor.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type {
  GenerationHarnessSettings,
  UpdateGenerationHarnessSettings,
} from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

@Traced()
@Injectable()
export class GenerationHarnessSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async assertScope(organizationId: string, brandId?: string): Promise<void> {
    if (!organizationId) {
      throw new NotFoundException('Organization');
    }
    const [organization, brand] = await Promise.all([
      this.prisma.organization.findFirst({
        where: { id: organizationId, isDeleted: false },
        select: { id: true },
      }),
      brandId
        ? this.prisma.brand.findFirst({
            where: { id: brandId, organizationId, isDeleted: false },
            select: { id: true },
          })
        : Promise.resolve(null),
    ]);
    if (!organization) {
      throw new NotFoundException('Organization');
    }
    if (brandId !== undefined && (!brandId || !brand)) {
      throw new NotFoundException('Brand');
    }
  }

  async get(
    organizationId: string,
    brandId?: string,
  ): Promise<GenerationHarnessSettings> {
    if (!organizationId) {
      throw new NotFoundException('Organization');
    }
    const [organizationRecord, organization, brand] = await Promise.all([
      this.prisma.organization.findFirst({
        where: { id: organizationId, isDeleted: false },
        select: { id: true },
      }),
      this.prisma.organizationSetting.findUnique({
        where: { organizationId },
        select: { isPromptEnhancementEnabled: true },
      }),
      brandId
        ? this.prisma.brand.findFirst({
            where: { id: brandId, organizationId, isDeleted: false },
            select: { id: true, isPromptEnhancementEnabled: true },
          })
        : Promise.resolve(null),
    ]);
    if (!organizationRecord) {
      throw new NotFoundException('Organization');
    }
    if (brandId !== undefined && (!brandId || !brand)) {
      throw new NotFoundException('Brand');
    }
    const organizationEnabled =
      organization?.isPromptEnhancementEnabled ?? null;
    const brandEnabled = brand?.isPromptEnhancementEnabled ?? null;
    return {
      organizationEnabled,
      brandEnabled,
      ...(brandId ? { brandId } : {}),
      isEnabled: brandEnabled ?? organizationEnabled ?? true,
      source:
        brandEnabled !== null
          ? 'brand'
          : organizationEnabled !== null
            ? 'organization'
            : 'default',
    };
  }

  /** A brand's value follows access to the brand; the workspace's needs an owner or admin. */
  async set(
    organizationId: string,
    actorUserId: string,
    input: UpdateGenerationHarnessSettings,
  ): Promise<GenerationHarnessSettings> {
    if (
      !['organization', 'brand'].includes(input.scope) ||
      (input.isEnabled !== null && typeof input.isEnabled !== 'boolean')
    ) {
      throw new BadRequestException(
        'scope and a boolean or null isEnabled are required',
      );
    }
    if (input.scope === 'brand' && !input.brandId?.trim()) {
      throw new BadRequestException('brandId is required for brand settings');
    }
    if (
      input.scope === 'organization' &&
      !(await isActiveManager(this.prisma, organizationId, actorUserId))
    ) {
      throw new ForbiddenException(
        'Only owners and admins can change this for the whole workspace. You can still change it for one of your brands.',
      );
    }
    await this.assertScope(organizationId, input.brandId);
    const data = { isPromptEnhancementEnabled: input.isEnabled };
    if (input.scope === 'brand') {
      const updated = await this.prisma.brand.updateMany({
        where: { id: input.brandId, organizationId, isDeleted: false },
        data,
      });
      if (updated.count === 0) throw new NotFoundException('Brand');
    } else {
      await this.prisma.organizationSetting.upsert({
        where: { organizationId },
        create: { organizationId, ...data },
        update: data,
      });
    }
    return this.get(organizationId, input.brandId);
  }
}
