import {
  ModuleSwitchedOffException,
  readModuleAccessDenial,
} from '@api/common/organization-modules/module-access-denial.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ForbiddenException, HttpException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

describe('readModuleAccessDenial', () => {
  it('recognises a switched-off module, which callers see as an unknown route', () => {
    const error = new ModuleSwitchedOffException('automation');

    expect(readModuleAccessDenial(error)).toEqual({
      code: 'ORGANIZATION_MODULE_SWITCHED_OFF',
      moduleId: 'automation',
    });
    expect(error.getStatus()).toBe(404);
    expect(error.getResponse()).toEqual(
      new NotFoundException('Route').getResponse(),
    );
  });

  it.each([
    ['a missing workflow', new NotFoundException('Workflow', 'workflow-1')],
    ['an unknown route', new NotFoundException('Route')],
    ['a brand nobody may use', new ForbiddenException('Brand access denied')],
    [
      'access that could not be verified',
      new HttpException({ code: 'ORGANIZATION_MODULE_UNAVAILABLE' }, 503),
    ],
    ['a database failure', new Error('database down')],
  ])('does not take %s for a refused module', (_what, error) => {
    expect(readModuleAccessDenial(error)).toBeNull();
  });
});
