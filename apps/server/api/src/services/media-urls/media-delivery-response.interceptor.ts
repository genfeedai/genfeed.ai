import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { ClipperFrameUrlService } from '@api/services/media-urls/clipper-frame-url.service';
import { getRequestMediaScope } from '@api/services/media-urls/request-media-scope';
import { isCloudDeployment } from '@genfeedai/config';
import {
  inspectMediaResponse,
  type MediaResponseInventory,
  projectMediaResponse,
  projectSocialAvatarUrls,
} from '@genfeedai/serializers';
import { ConfigService } from '@libs/config/config.service';
import { signCdnUrl } from '@libs/media/media-url.util';
import { getTenantContext } from '@libs/prisma/tenant-context';
import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Observable } from 'rxjs';
import { mergeMap } from 'rxjs';

/** HTTP adapter for the serializer's typed, record-bound response projection. */
@Injectable()
export class MediaDeliveryResponseInterceptor implements NestInterceptor {
  constructor(
    private readonly issuer: AuthorizedMediaUrlService,
    private readonly config: ConfigService,
    private readonly clipperFrameUrls: ClipperFrameUrlService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (!isCloudDeployment() || !this.config.isAuthorizedMediaDeliveryEnabled)
      return next.handle();
    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();
    const user = request.user;
    const isPlatformAdmin = Boolean(user) && getIsSuperAdmin(user, request);
    return next.handle().pipe(
      mergeMap(async (response: unknown) => {
        const isOrganizationView = Boolean(user?.organizationId);
        const inventory = inspectMediaResponse(response, isOrganizationView);
        if (!inventory.hasMediaNodes && !inventory.hasSocialAvatars) {
          return response;
        }
        const mediaProjected = inventory.hasMediaNodes
          ? await this.projectMedia(
              response,
              inventory,
              user,
              isPlatformAdmin,
              request,
            )
          : response;
        return inventory.hasSocialAvatars
          ? projectSocialAvatarUrls(mediaProjected, (url) =>
              signCdnUrl(url, this.config.mediaUrlConfig),
            )
          : mediaProjected;
      }),
    );
  }

  private async projectMedia(
    response: unknown,
    inventory: MediaResponseInventory,
    user: AuthenticatedUser | undefined,
    isPlatformAdmin: boolean,
    request: Request,
  ): Promise<unknown> {
    const { assetIds, clipperFrames, clipperIngredientIds, ingredientIds } =
      inventory;
    // Unauthenticated/public resources never receive an original grant.
    if (!user?.organizationId) {
      const [projections, assets] = await Promise.all([
        ingredientIds.length > 0
          ? this.issuer.projectPublicIngredients(ingredientIds)
          : Promise.resolve([]),
        assetIds.length > 0
          ? this.issuer.projectPublicBrandAssets(assetIds)
          : Promise.resolve([]),
      ]);
      return projectMediaResponse(response, projections, false, assets);
    }
    // Authorize against the organization this request is pinned to. A
    // superadmin reading another organization (`?organizationId=`) runs
    // under that tenant, and a read under the session organization would
    // trip the tenant guard. The session's brand belongs to the session
    // organization, so it applies only when the two are the same.
    const organizationId =
      getTenantContext()?.organizationId ?? user.organizationId;
    const userId = user.userId || user.id;
    const sessionScope = {
      brandId:
        organizationId === user.organizationId ? user.brandId : undefined,
      organizationId,
      userId,
    };
    // A thread route that proved this member's access registered the thread's
    // scope; it applies only to the same member in the same organization.
    const threadScope = getRequestMediaScope(request);
    const scope =
      threadScope?.organizationId === organizationId &&
      threadScope.userId === userId
        ? threadScope
        : sessionScope;
    // A platform admin's cross-organization views (admin Library and
    // Generations) list other tenants' assets; those need grants too.
    const [projections, assets, deletedIds, frames] = await Promise.all([
      ingredientIds.length > 0
        ? isPlatformAdmin
          ? this.issuer.projectIngredientsForPlatformAdmin(scope, ingredientIds)
          : this.issuer.projectIngredients(scope, ingredientIds)
        : Promise.resolve([]),
      assetIds.length > 0
        ? this.issuer.projectAssets(scope, assetIds)
        : Promise.resolve([]),
      clipperIngredientIds.length > 0
        ? this.issuer.readDeletedIngredientIds(scope, clipperIngredientIds)
        : Promise.resolve([]),
      this.clipperFrameUrls.projectFrames(scope, clipperFrames),
    ]);
    return projectMediaResponse(
      response,
      projections,
      true,
      assets,
      deletedIds,
      frames,
    );
  }
}
