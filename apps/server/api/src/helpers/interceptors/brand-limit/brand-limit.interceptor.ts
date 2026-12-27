import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { runUnderBrandLimit } from '@libs/prisma/brand-limit.context';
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
 * Binds the brands of a brand-limited API key or member to the request, so
 * everything the handler runs, awaited or not, knows its limit. The guard that
 * resolved the list refused the request if it could not.
 */
@Injectable()
export class BrandLimitInterceptor implements NestInterceptor {
  intercept(
    executionContext: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    const user = executionContext
      .switchToHttp()
      .getRequest<BrandLimitedRequest>().user;
    const brandIds = user?.allowedBrandIds;
    if (!brandIds) {
      return next.handle();
    }

    // handle() binds the async context it is called in, so call it inside.
    return new Observable<unknown>((subscriber) =>
      runUnderBrandLimit(
        {
          brandIds,
          heldByUserId: user.userId ?? user.id,
          sharedCharactersIn: user.sharedCharactersIn,
        },
        () => {
          const subscription = next.handle().subscribe({
            complete: () => subscriber.complete(),
            error: (error: unknown) => subscriber.error(error),
            next: (value: unknown) => subscriber.next(value),
          });
          return () => subscription.unsubscribe();
        },
      ),
    );
  }
}
