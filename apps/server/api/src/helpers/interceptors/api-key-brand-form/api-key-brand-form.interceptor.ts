import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { findRecordOutsideBrands } from '@api/collections/api-keys/utils/find-record-outside-brands.util';
import { assertRequestWithinKeyBrands } from '@api/helpers/utils/auth/assert-within-key-brands.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { Observable } from 'rxjs';

/**
 * The brand limit of an API key for multipart routes. A multipart body is
 * parsed after the guards run, so `ApiKeyAuthGuard` sees no form fields. List
 * this after the file interceptor.
 */
@Injectable()
export class ApiKeyBrandFormInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    const request = context.switchToHttp().getRequest();
    const user: AuthenticatedUser | undefined = request.user;
    const allowedBrandIds = user?.allowedBrandIds;

    if (user && allowedBrandIds) {
      await assertRequestWithinKeyBrands(
        request,
        {
          brandIds: allowedBrandIds,
          sharedCharactersIn: user.sharedCharactersIn,
        },
        (ids, usable) =>
          findRecordOutsideBrands(
            this.prisma,
            user.organizationId,
            allowedBrandIds,
            ids,
            usable,
          ),
      );
    }

    return next.handle();
  }
}
