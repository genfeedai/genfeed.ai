import {
  CreditsGuard,
  type CreditsGuardRequest,
} from '@api/helpers/guards/credits/credits.guard';
import { ActivitySource } from '@genfeedai/contracts';
import {
  BadRequestException,
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';

/** Credits held for each source video a hook remix downloads and renders. */
export const HOOK_REMIX_CREDITS_PER_VIDEO = 1;

const MAX_SOURCE_VIDEOS = 50;

/**
 * Prices a hook remix at a flat amount per distinct source video and holds the
 * whole amount before any download starts. The count comes from the request
 * itself, never from a client-supplied `outputs` value. The credits
 * interceptor settles the hold on success and releases it on failure.
 */
@Injectable()
export class HookRemixCreditsGuard implements CanActivate {
  constructor(private readonly creditsGuard: CreditsGuard) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<CreditsGuardRequest>();
    const body = request.body;
    const urls: unknown[] = Array.isArray(body?.youtubeUrls)
      ? body.youtubeUrls
      : [body?.youtubeUrl];

    if (
      urls.length === 0 ||
      urls.length > MAX_SOURCE_VIDEOS ||
      urls.some((url) => typeof url !== 'string')
    ) {
      throw new BadRequestException('A source video URL is required');
    }

    const admission = {
      ...request,
      body: {},
      creditsOutputCount: new Set(urls).size,
    };
    const result = await this.creditsGuard.admit(admission, {
      amount: HOOK_REMIX_CREDITS_PER_VIDEO,
      description: 'Hook remix',
      isBodyModelIgnored: true,
      source: ActivitySource.VIDEO_PROCESSING,
    });
    request.creditsConfig = admission.creditsConfig;
    return result;
  }
}
