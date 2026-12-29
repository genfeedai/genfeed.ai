import { ConfigService } from '@files/config/config.service';
import { isSelfHostedDeployment } from '@genfeedai/config';
import {
  FILES_SERVICE_KEY_HEADER,
  readFilesServiceKey,
} from '@libs/auth/files-service-key';
import {
  FILES_UPLOAD_TOKEN_QUERY_PARAM,
  type FilesUploadGrant,
  verifyFilesUploadToken,
} from '@libs/auth/files-upload-token';
import { isBearerTokenValid } from '@libs/auth/internal-api-key.guard';
import { isPublicRoute } from '@libs/decorators/public.decorator';
import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  ServiceUnavailableException,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import type { Request } from 'express';

const IS_SELF_HOSTED_BROWSER_ROUTE_KEY = 'isSelfHostedBrowserRoute';

/**
 * Marks a route a client calls directly on a self-hosted install, where the API
 * hands it a files-service URL instead of a presigned S3 URL. There the route
 * also accepts the upload token the API signed into that URL.
 */
export const SelfHostedBrowserRoute = () =>
  SetMetadata(IS_SELF_HOSTED_BROWSER_ROUTE_KEY, true);

/** `uploadGrant` is set when an upload token, not the service key, let it in. */
export type UploadGrantRequest = Request & { uploadGrant?: FilesUploadGrant };

const UPLOAD_TOKEN_REQUIRED_MESSAGE =
  'Upload token missing or expired. Request a new upload URL and use it unchanged. If you use the Genfeed CLI, update it.';

/**
 * App-wide service-to-service guard for the files service. Every route requires
 * the internal service key in `x-api-key`, except `@Public()` health routes; a
 * self-hosted browser route also accepts a signed upload token. It fails closed: with no key configured, every
 * protected route answers 503, except under `NODE_ENV=development` (like the
 * shared `InternalApiKeyGuard`), where `.env.example` leaves the key empty.
 * The self-hosted image always generates a key in its entrypoint.
 */
@Injectable()
class FilesServiceKeyGuard implements CanActivate {
  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    if (isPublicRoute(this.reflector, context)) {
      return true;
    }

    const expected = readFilesServiceKey((key) => this.configService.get(key));
    if (!expected) {
      if (this.configService.isDevelopment) {
        return true;
      }

      throw new ServiceUnavailableException(
        'Files service authentication is not configured',
      );
    }

    const request = context.switchToHttp().getRequest<UploadGrantRequest>();
    const supplied = request.headers[FILES_SERVICE_KEY_HEADER];
    if (
      typeof supplied === 'string' &&
      isBearerTokenValid(supplied, expected)
    ) {
      return true;
    }

    if (isSelfHostedDeployment() && this.isSelfHostedBrowserRoute(context)) {
      request.uploadGrant = this.readUploadGrant(request, expected);
      return true;
    }

    throw new UnauthorizedException();
  }

  private readUploadGrant(
    request: Request,
    serviceKey: string,
  ): FilesUploadGrant {
    const token = request.query[FILES_UPLOAD_TOKEN_QUERY_PARAM];
    const grant =
      typeof token === 'string'
        ? verifyFilesUploadToken(token, serviceKey)
        : null;
    if (!grant) {
      throw new UnauthorizedException(UPLOAD_TOKEN_REQUIRED_MESSAGE);
    }

    return grant;
  }

  private isSelfHostedBrowserRoute(context: ExecutionContext): boolean {
    return (
      this.reflector.getAllAndOverride<boolean>(
        IS_SELF_HOSTED_BROWSER_ROUTE_KEY,
        [context.getHandler(), context.getClass()],
      ) ?? false
    );
  }
}

/** Registers the guard for every route of the files app. */
export const FILES_SERVICE_KEY_GUARD_PROVIDER = {
  provide: APP_GUARD,
  useClass: FilesServiceKeyGuard,
};
