import { isMediaScopeMember } from '@api/services/media-urls/media-delivery-policy.util';
import { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type {
  ClipperFrameProjection,
  ClipperFrameReference,
  MediaDeliveryScope,
} from '@genfeedai/contracts/interfaces';
import { clipperReferenceFrameUploadKey } from '@genfeedai/helpers';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/**
 * Signs the still pictures of Clipper projects. A picture has no Library
 * record, so its project is the authorization, and the key is rebuilt from the
 * project and never read from the response.
 */
@Traced()
@Injectable()
export class ClipperFrameUrlService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly urls: MediaUrlService,
  ) {}

  async projectFrames(
    scope: MediaDeliveryScope,
    frames: readonly ClipperFrameReference[],
  ): Promise<ClipperFrameProjection[]> {
    if (frames.length === 0) return [];
    const { brandId, organizationId } = scope;
    const projects = await this.prisma.clipperProject.findMany({
      select: { brandId: true, id: true, userId: true },
      where: {
        id: { in: [...new Set(frames.map(({ projectId }) => projectId))] },
        isDeleted: false,
        organizationId,
      },
    });
    const readable = new Set(
      projects
        .filter(
          (project) =>
            !brandId ||
            !project.brandId ||
            project.brandId === brandId ||
            isMediaScopeMember(scope, project.userId),
        )
        .map(({ id }) => id),
    );
    return frames
      .filter(({ projectId }) => readable.has(projectId))
      .map(({ frameId, projectId }) => ({
        frameId,
        projectId,
        url: this.urls.buildUrl(
          `ingredients/images/${clipperReferenceFrameUploadKey({
            frameId,
            organizationId,
            projectId,
          })}`,
        ),
      }));
  }
}
