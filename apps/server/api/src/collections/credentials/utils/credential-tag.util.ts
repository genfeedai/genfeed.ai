import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import type { CredentialDocument } from '@api/collections/credentials/credential.types';
import type { CreateTagDto } from '@api/collections/tags/dto/create-tag.dto';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { TagCategory } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

/** Creates a credential-scoped tag and attaches it in one transaction. */
export const createAndAttachCredentialTag = traced(
  'createAndAttachCredentialTag',
  (
    prisma: PrismaService,
    credentialId: string,
    organizationId: string,
    userId: string,
    createTagDto: CreateTagDto,
  ): Promise<CredentialDocument> => {
    return prisma.$transaction(async (tx) => {
      const credential = await tx.credential.findFirst({
        select: { brandId: true, id: true, platform: true },
        where: {
          id: credentialId,
          isDeleted: false,
          organizationId,
        },
      });

      if (!credential) {
        throw new NotFoundException('Credential', credentialId);
      }
      assertPlatformAvailable(credential.platform);

      const tag = await tx.tag.create({
        data: {
          ...(createTagDto.backgroundColor !== undefined && {
            backgroundColor: createTagDto.backgroundColor,
          }),
          brandId: credential.brandId,
          category: TagCategory.CREDENTIAL,
          ...(createTagDto.description !== undefined && {
            description: createTagDto.description,
          }),
          ...(createTagDto.key !== undefined && { key: createTagDto.key }),
          label: createTagDto.label,
          organizationId,
          ...(createTagDto.textColor !== undefined && {
            textColor: createTagDto.textColor,
          }),
          userId,
        },
        select: { id: true },
      });

      return tx.credential.update({
        data: { tags: { connect: { id: tag.id } } },
        include: { tags: true },
        where: {
          id: credential.id,
          isDeleted: false,
          organizationId,
        },
      });
    });
  },
);
