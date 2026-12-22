import {
  isYoutubeHiddenFrom,
  runWithYoutubeExclusion,
} from '@api/action-origin/youtube-app-only.policy';
import { hasHiddenYoutubeHistory } from '@api/action-origin/youtube-app-only.records';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { withoutVoiceSamples } from '@api/helpers/interceptors/voice-samples/voice-samples.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { concatMap, type Observable } from 'rxjs';

const FRESH_VOICE_KEY = 'freshVoice';

/** The response is a voice just drafted from posts this caller may read. */
export const ReturnsFreshVoice = () => SetMetadata(FRESH_VOICE_KEY, true);

/**
 * YouTube is available only in the Genfeed app. A brand travels in many
 * responses, so the saved voice samples of a brand with YouTube history are left
 * out here for outside callers.
 */
@Injectable()
export class VoiceSamplesInterceptor implements NestInterceptor {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const { user } = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();
    const organizationId = user?.organizationId;
    if (
      !organizationId ||
      !isYoutubeHiddenFrom() ||
      this.reflector.get<boolean>(FRESH_VOICE_KEY, context.getHandler())
    ) {
      return next.handle();
    }
    return next
      .handle()
      .pipe(
        concatMap((body: unknown) => this.withoutSamples(body, organizationId)),
      );
  }

  private async withoutSamples(
    body: unknown,
    organizationId: string,
  ): Promise<unknown> {
    // A sample outside any brand is judged by the whole organization.
    const brandIds = new Set<string | undefined>();
    withoutVoiceSamples(body, (brandId) => {
      brandIds.add(brandId);
      return false;
    });
    const hidden = new Set<string | undefined>();
    for (const brandId of brandIds) {
      const hasHistory = await runWithYoutubeExclusion(true, () =>
        hasHiddenYoutubeHistory(this.prisma, organizationId, brandId),
      );
      if (hasHistory) hidden.add(brandId);
    }
    return hidden.size > 0
      ? withoutVoiceSamples(body, (brandId) => hidden.has(brandId))
      : body;
  }
}
