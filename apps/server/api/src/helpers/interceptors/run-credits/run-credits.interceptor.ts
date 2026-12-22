import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { omitRunCredits } from '@api/helpers/utils/response/omit-run-credits.util';
import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { map, type Observable } from 'rxjs';

/** Leaves credit and cost fields out of responses to brand-limited keys. */
@Injectable()
export class RunCreditsInterceptor implements NestInterceptor {
  intercept(
    executionContext: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    const { user } = executionContext
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();
    return user?.isApiKey && user.allowedBrandIds
      ? next.handle().pipe(map(omitRunCredits))
      : next.handle();
  }
}
