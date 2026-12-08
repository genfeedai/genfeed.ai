import { platformOperatorUserWhere } from '@api/auth/shared/platform-operator.util';
import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import type { RequestWithContext } from '@api/common/middleware/request-context.middleware';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { MCP_OPERATOR_ACCESS_KEY } from '@api/endpoints/admin/guards/mcp-operator-access.decorator';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ApiKeyScope } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { markSecurityEvent } from '@libs/logger/wide-event/wide-event.security';
import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

/**
 * The gate of the reviewed `/admin/*` routes.
 *
 * A browser or CLI session keeps the two checks every admin route has: the
 * caller's IP is on `ADMIN_ALLOWED_IPS`, and the account is a platform
 * superadmin. An operator session on `/mcp/admin` cannot meet the IP check (a
 * hosted agent calls from a vendor data-center address, and the MCP server
 * declares its client unknown on purpose), so for a route marked
 * `@McpOperatorAccess()` identity stands in for it: the key must come from the
 * admin consent, hold the `admin` scope, and its user must be a platform
 * operator right now (role, staff email on Cloud, not banned or deleted).
 * Every operator call is logged with the acting user.
 */
@Injectable()
export class AdminAccessGuard implements CanActivate {
  private readonly context = 'AdminAccessGuard';

  constructor(
    private readonly ipWhitelist: IpWhitelistGuard,
    private readonly superAdmin: SuperAdminGuard,
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithContext>();

    if (!this.isOperatorSession(context, request)) {
      return (
        this.ipWhitelist.canActivate(context) &&
        this.superAdmin.canActivate(context)
      );
    }

    const userId = request.user?.userId ?? '';
    const operator = userId
      ? await this.prisma.user.findFirst({
          select: { id: true },
          where: platformOperatorUserWhere(userId),
        })
      : null;
    if (!operator) {
      this.logger.warn(
        `${this.context} refused an operator session that is no longer a platform operator`,
        { userId },
      );
      markSecurityEvent('admin_access_refused');
      throw new ForbiddenException('Platform operator access required');
    }

    this.logger.log(`${this.context} operator call`, {
      method: request.method,
      organizationId: request.params?.organizationId,
      path: request.route?.path ?? request.path,
      userId,
    });
    return true;
  }

  private isOperatorSession(
    context: ExecutionContext,
    request: RequestWithContext,
  ): boolean {
    const isReviewed = this.reflector.getAllAndOverride<boolean | undefined>(
      MCP_OPERATOR_ACCESS_KEY,
      [context.getHandler(), context.getClass()],
    );
    const user = request.user;
    return (
      isReviewed === true &&
      user?.isApiKey === true &&
      user.mcpAccessMode === 'admin' &&
      user.scopes?.includes(ApiKeyScope.ADMIN) === true
    );
  }
}
