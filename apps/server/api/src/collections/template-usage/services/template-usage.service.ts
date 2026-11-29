import { TemplateUsageEntity } from '@api/collections/template-usage/entities/template-usage.entity';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { TemplateUsage } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class TemplateUsageService {
  constructor(private readonly prisma: PrismaService) {}

  private normalizeUsage(usage: TemplateUsage): TemplateUsageEntity {
    return {
      ...(usage as unknown as TemplateUsageEntity),
      organization: usage.organizationId,
      template: usage.templateId,
      user: usage.userId,
    };
  }

  /**
   * Create a usage record
   */
  async create(data: {
    organization: string;
    user?: string;
    template: string;
    generatedContent: string;
    variables?: Record<string, string>;
  }): Promise<TemplateUsageEntity> {
    if (!data.user) {
      throw new Error('Template usage requires a user id');
    }

    const usage = await this.prisma.templateUsage.create({
      data: {
        organizationId: data.organization,
        templateId: data.template,
        userId: data.user,
      },
    });

    return this.normalizeUsage(usage);
  }

  /**
   * Count usage for a template
   */
  countByTemplate(templateId: string): Promise<number> {
    // tenant-scope-ignore: usage count is per template across all organizations by design
    return this.prisma.templateUsage.count({
      where: { templateId },
    });
  }

  /**
   * Find usage records by organization
   */
  async findByOrganization(
    organizationId: string,
    limit: number = 50,
  ): Promise<TemplateUsageEntity[]> {
    const usages = await this.prisma.templateUsage.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
      where: { organizationId },
    });

    return usages as unknown as TemplateUsageEntity[];
  }
}
