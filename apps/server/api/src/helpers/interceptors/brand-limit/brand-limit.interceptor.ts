import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { Observable } from 'rxjs';

type BrandLimitedRequest = Request & { user?: AuthenticatedUser };

/**
 * Binds the brands of a brand-limited API key to the request, so everything the
 * handler runs, awaited or not, knows its limit. The guard that authenticated
 * the key resolved the list and refused the request if it could not.
 */
@Injectable()
export class BrandLimitInterceptor implements NestInterceptor {
  intercept(
    executionContext: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    const brandIds = executionContext
      .switchToHttp()
      .getRequest<BrandLimitedRequest>().user?.allowedBrandIds;
    if (!brandIds) {
      return next.handle();
    }

    // handle() binds the async context it is called in, so call it inside.
    return new Observable<unknown>((subscriber) =>
      runWithBrandLimit(brandIds, () => {
        const subscription = next.handle().subscribe({
          complete: () => subscriber.complete(),
          error: (error: unknown) => subscriber.error(error),
          next: (value: unknown) => subscriber.next(value),
        });
        return () => subscription.unsubscribe();
      }),
    );
  }
}
