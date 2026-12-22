import type { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { sleep } from '@genfeedai/helpers/async/sleep';
import { traced } from '@libs/tracing/traced';
import { HttpException, HttpStatus } from '@nestjs/common';

const MAX_ATTEMPTS = 4;
const BACKOFF_MS = 500;

/**
 * Automation access for a scheduled fire. The fire's job has one attempt, so a
 * check that could not be verified (503) would lose the run until the next
 * tick. It is repeated a few times before anything is written or dispatched;
 * a refusal is final, and access that stays unverified still fails the fire.
 */
export const assertScheduledAutomationAccess = traced(
  'assertScheduledAutomationAccess',
  async (
    moduleAccess: Pick<OrganizationModuleAccessService, 'assertAccess'>,
    organizationId: string,
  ): Promise<void> => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await moduleAccess.assertAccess(organizationId, 'automation');
      } catch (error: unknown) {
        const isUnverified =
          error instanceof HttpException &&
          error.getStatus() === HttpStatus.SERVICE_UNAVAILABLE;
        if (!isUnverified || attempt >= MAX_ATTEMPTS) throw error;
        await sleep(BACKOFF_MS * attempt * (1 + Math.random()));
      }
    }
  },
);
