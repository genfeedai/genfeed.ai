import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { OrganizationModuleId } from '@genfeedai/contracts/constants';
import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * A module is switched off for the whole platform. Callers get the 404 its app
 * route gives; background work recognises the type and skips.
 */
export class ModuleSwitchedOffException extends NotFoundException {
  constructor(readonly moduleId: OrganizationModuleId) {
    super('Route');
  }
}

export interface ModuleAccessDenial {
  code: string;
  moduleId: string;
}

const SUBSCRIPTION_REQUIRED = 'ORGANIZATION_MODULE_SUBSCRIPTION_REQUIRED';

/**
 * Why `OrganizationModuleAccessService` refused on purpose: the module is
 * switched off, or needs a subscription. Null for everything else, so access
 * that could not be verified (503) stays retryable and another 403 or 404,
 * such as a missing workflow, still fails.
 */
export function readModuleAccessDenial(
  error: unknown,
): ModuleAccessDenial | null {
  if (error instanceof ModuleSwitchedOffException) {
    return {
      code: 'ORGANIZATION_MODULE_SWITCHED_OFF',
      moduleId: error.moduleId,
    };
  }
  if (!(error instanceof HttpException)) return null;
  if (error.getStatus() !== HttpStatus.FORBIDDEN) return null;
  const response = error.getResponse();
  if (typeof response !== 'object' || response === null) return null;
  const { code, moduleId } = response as Record<string, unknown>;
  if (code !== SUBSCRIPTION_REQUIRED) return null;
  return {
    code: SUBSCRIPTION_REQUIRED,
    moduleId: typeof moduleId === 'string' ? moduleId : 'unknown',
  };
}
