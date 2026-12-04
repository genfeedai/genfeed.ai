import { NotFoundException } from '@api/exceptions/not-found.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  type BrandVideoFinishingV1,
  parseBrandVideoFinishing,
} from '@genfeedai/contracts/api-types/contracts/brand-video-finishing.contract';
import type { IBrandKitDraft } from '@genfeedai/contracts/interfaces';
import { BrandOsRevisionStatus, Prisma, toPrismaJson } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** The watermark values an operator can change on a brand (#12180). */
export interface OperatorWatermarkPatch {
  watermarkOpacity?: number;
  watermarkPosition?: BrandVideoFinishingV1['watermark']['position'];
  /** `null` or a blank string clears the text. */
  watermarkText?: string | null;
}

/**
 * An operator changes the watermark text, opacity or position. The brand row
 * and every live Brand OS revision (the approved one and any open draft) take
 * the same change in one transaction, so a later draft cannot carry the old
 * values back to the row on approval (#12180). Superseded revisions stay as
 * history, and a revision written before finishing existed has nothing to
 * correct.
 */
@Traced()
@Injectable()
export class BrandOperatorWatermarkService {
  constructor(private readonly prisma: PrismaService) {}

  async apply(
    organizationId: string,
    brandId: string,
    patch: OperatorWatermarkPatch,
  ): Promise<void> {
    const text =
      patch.watermarkText === undefined
        ? undefined
        : patch.watermarkText?.trim() || null;
    const columns = {
      ...(patch.watermarkOpacity === undefined
        ? {}
        : { watermarkOpacity: patch.watermarkOpacity }),
      ...(patch.watermarkPosition === undefined
        ? {}
        : { watermarkPosition: patch.watermarkPosition }),
      ...(text === undefined ? {} : { watermarkText: text }),
    };
    if (Object.keys(columns).length === 0) return;
    await this.prisma.$transaction(async (tx) => {
      // sql-risk-audit: ignore raw-sql-review -- Row lock on one brand by primary key and organization (the same lock the Brand OS revisions take); it reads no other rows and is released at commit.
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "brands" WHERE "id" = ${brandId} AND "organizationId" = ${organizationId} AND "isDeleted" = false FOR UPDATE`,
      );
      const brand = await tx.brand.findFirst({
        select: { id: true },
        where: { id: brandId, isDeleted: false, organizationId },
      });
      if (!brand) throw new NotFoundException('Brand');
      // sql-risk-audit: ignore bulk-write-tenant-review -- scoped by the locked brand id and organization.
      await tx.brand.updateMany({
        data: columns,
        where: { id: brandId, isDeleted: false, organizationId },
      });
      // sql-risk-audit: ignore unbounded-read -- one brand's live revisions: at most one approved plus its open drafts, never superseded history.
      const live = await tx.brandOsRevision.findMany({
        where: {
          brandId,
          isDeleted: false,
          organizationId,
          status: { not: BrandOsRevisionStatus.SUPERSEDED },
        },
      });
      for (const revision of live) {
        const content = revision.content as unknown as IBrandKitDraft;
        const finishing = parseBrandVideoFinishing(content.finishing);
        if (!finishing) continue;
        const { text: previousText, ...watermark } = finishing.watermark;
        const nextText = text === undefined ? previousText : text;
        const next: BrandVideoFinishingV1 = {
          ...finishing,
          watermark: {
            ...watermark,
            ...(patch.watermarkOpacity === undefined
              ? {}
              : { opacity: patch.watermarkOpacity }),
            ...(patch.watermarkPosition === undefined
              ? {}
              : { position: patch.watermarkPosition }),
            ...(nextText ? { text: nextText } : {}),
          },
        };
        const isDraft = revision.status === BrandOsRevisionStatus.DRAFT;
        await tx.brandOsRevision.update({
          data: {
            content: toPrismaJson({ ...content, finishing: next }),
            // An open draft moves on, so an approval holding the old token reloads.
            ...(isDraft
              ? {
                  updatedAt: new Date(
                    Math.max(Date.now(), revision.updatedAt.getTime() + 1),
                  ),
                }
              : {}),
          },
          where: {
            brandId,
            id: revision.id,
            isDeleted: false,
            organizationId,
          },
        });
      }
    });
  }
}
