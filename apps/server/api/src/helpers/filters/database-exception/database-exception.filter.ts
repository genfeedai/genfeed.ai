import { AllExceptionFilter } from '@api/helpers/filters/all-exception/all-exception.filter';
import { isTransientDatabaseFailure } from '@api/shared/utils/transient-database-failure.util';
import { redactSensitiveString } from '@genfeedai/helpers/security/redact-sensitive-value.helper';
import { recordWideEventError } from '@libs/logger/wide-event/wide-event.context';
import { type ArgumentsHost, Catch, HttpStatus } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import type { Request as ExpressRequest } from 'express';

type DatabaseException = {
  code?: unknown;
  message?: unknown;
  meta?: unknown;
  name?: unknown;
};

@Catch()
export class DatabaseExceptionFilter extends AllExceptionFilter {
  public catch(exception: unknown, host: ArgumentsHost) {
    const exceptionObj = exception as DatabaseException;

    if (!this.isPrismaError(exceptionObj)) {
      return super.catch(exception, host);
    }

    const ctx = host.switchToHttp();
    const res = ctx.getResponse();
    const req = ctx.getRequest<ExpressRequest>();

    const { detail, status, title } = this.mapPrismaError(exceptionObj);

    // P2002/P2003/P2025 are expected request-level outcomes (conflict, bad
    // relation, missing record) mapped to 4xx — only unexpected Prisma errors
    // (e.g. PrismaClientValidationError = query built against a stale schema)
    // belong in Sentry.
    const isExpectedClientError =
      exceptionObj.code === 'P2002' ||
      exceptionObj.code === 'P2003' ||
      exceptionObj.code === 'P2025';

    recordWideEventError(exception, {
      code:
        typeof exceptionObj.code === 'string' ? exceptionObj.code : undefined,
      message: `${title}: ${detail}`,
      status,
    });

    if (this.SENTRY_ENVIRONMENT !== 'development' && !isExpectedClientError) {
      Sentry.captureException(exception);
    }

    this.writeJsonApiError(res, {
      detail,
      pointer: redactSensitiveString(req.originalUrl),
      status,
      title,
    });
  }

  private isPrismaError(exception: DatabaseException): boolean {
    // The driver adapter raises its own error for a write conflict or a dropped
    // connection outside a Prisma call, such as while committing.
    return (
      typeof exception.name === 'string' &&
      (exception.name.startsWith('PrismaClient') ||
        exception.name === 'DriverAdapterError')
    );
  }

  private mapPrismaError(exception: DatabaseException): {
    detail: string;
    status: HttpStatus;
    title: string;
  } {
    switch (exception.code) {
      case 'P2002':
        return {
          detail: 'A record with this value already exists',
          status: HttpStatus.CONFLICT,
          title: 'Duplicate Entry',
        };
      case 'P2003':
        return {
          detail: 'Related record does not exist or cannot be used',
          status: HttpStatus.BAD_REQUEST,
          title: 'Invalid Relationship',
        };
      case 'P2025':
        return {
          detail: 'The requested record was not found',
          status: HttpStatus.NOT_FOUND,
          title: 'Record Not Found',
        };
      default: {
        const isTransient = isTransientDatabaseFailure(exception);
        return {
          // Never expose raw Prisma/DB error messages in production — they can contain
          // schema details, table names, and constraint names.
          detail: this.isProduction
            ? 'Database operation failed'
            : typeof exception.message === 'string'
              ? exception.message
              : 'Database operation failed',
          // The caller did nothing wrong. A conflict or a lost connection passes
          // on its own; anything else is a fault in our query or schema.
          status: isTransient
            ? HttpStatus.SERVICE_UNAVAILABLE
            : HttpStatus.INTERNAL_SERVER_ERROR,
          title: this.isProduction
            ? 'Database Error'
            : typeof exception.name === 'string'
              ? exception.name
              : 'Database Error',
        };
      }
    }
  }
}
