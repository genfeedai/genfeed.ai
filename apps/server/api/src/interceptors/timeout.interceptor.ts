import {
  REQUEST_TIMEOUT_MS,
  type RequestTimeoutPolicy,
  resolveRequestTimeoutMs,
} from '@api/helpers/decorators/request-timeout/request-timeout.decorator';
import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  RequestTimeoutException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, TimeoutError, throwError } from 'rxjs';
import { catchError, timeout } from 'rxjs/operators';

@Injectable()
export class TimeoutInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const handler = context.getHandler();
    const policy = handler
      ? this.reflector.get<RequestTimeoutPolicy>(REQUEST_TIMEOUT_MS, handler)
      : undefined;
    const timeoutMs = resolveRequestTimeoutMs(
      policy,
      typeof policy === 'function'
        ? context
            .switchToHttp()
            .getRequest<{ params: Record<string, string> }>().params
        : undefined,
    );
    return next.handle().pipe(
      timeout(timeoutMs),
      catchError((error: unknown) => {
        if (error instanceof TimeoutError) {
          return throwError(new RequestTimeoutException());
        }

        return throwError(error);
      }),
    );
  }
}
