import { describe, expect, it } from 'vitest';
import {
  countUndeclaredWriteHandlers,
  findRolesGuardViolations,
  findWriteRoleViolations,
} from './check-roles-guard';

const controller = (body: string) => ({
  file: 'apps/server/api/src/example.controller.ts',
  source: body,
});

describe('findRolesGuardViolations', () => {
  it('flags a method role without the guard', () => {
    const violations = findRolesGuardViolations([
      controller(`
@Controller('things')
export class ThingsController {
  @Post()
  @RolesDecorator('superadmin')
  create() {}
}`),
    ]);

    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain('method create');
  });

  it('flags a class role without the guard', () => {
    expect(
      findRolesGuardViolations([
        controller(`
@RolesDecorator('admin')
@Controller('things')
export class ThingsController {}`),
      ]),
    ).toHaveLength(1);
  });

  it('flags a guard that is not RolesGuard', () => {
    expect(
      findRolesGuardViolations([
        controller(`
@UseGuards(OtherGuard)
@Controller('things')
export class ThingsController {
  @RolesDecorator('admin')
  update() {}
}`),
      ]),
    ).toHaveLength(1);
  });

  it('accepts a class-level guard', () => {
    expect(
      findRolesGuardViolations([
        controller(`
@UseGuards(RolesGuard)
@Controller('things')
export class ThingsController {
  @RolesDecorator('admin')
  update() {}
}`),
      ]),
    ).toHaveLength(0);
  });

  it('accepts a method-level guard next to other guards', () => {
    expect(
      findRolesGuardViolations([
        controller(`
@Controller('things')
export class ThingsController {
  @UseGuards(AuthGuard, RolesGuard)
  @RolesDecorator('admin')
  update() {}
}`),
      ]),
    ).toHaveLength(0);
  });

  it('ignores controllers without a role decorator', () => {
    expect(
      findRolesGuardViolations([
        controller(`
@Controller('things')
export class ThingsController {
  @Get()
  list() {}
}`),
      ]),
    ).toHaveLength(0);
  });
});

const APP_MODULE_WITH_GUARD = `
providers: [
  { provide: APP_GUARD, useExisting: ReadOnlyRoleGuard },
]`;

describe('write route declarations', () => {
  const source = `
@Controller('things')
export class ThingsController {
  @Post()
  create() {}

  @Post('quote')
  @ApiKeyReadAccess()
  quote() {}

  @Patch(':id')
  @AnyMemberWrite()
  touch() {}

  @Delete(':id')
  @UseGuards(RolesGuard)
  @RolesDecorator('admin')
  remove() {}

  @Get()
  list() {}
}`;

  it('counts only the write handlers that declare nothing', () => {
    expect(countUndeclaredWriteHandlers([controller(source)])).toEqual({
      'apps/server/api/src/example.controller.ts': 1,
    });
  });

  it('treats a marked class as declared', () => {
    expect(
      countUndeclaredWriteHandlers([
        controller(`
@AnyMemberWrite()
@Controller('me')
export class MeController {
  @Patch()
  update() {}
}`),
      ]),
    ).toEqual({});
  });

  it('flags a write handler beyond the baseline', () => {
    const violations = findWriteRoleViolations(
      [controller(source)],
      {},
      APP_MODULE_WITH_GUARD,
    );

    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain('new write handler');
  });

  it('accepts a write handler that is within the baseline', () => {
    expect(
      findWriteRoleViolations(
        [controller(source)],
        { 'apps/server/api/src/example.controller.ts': 1 },
        APP_MODULE_WITH_GUARD,
      ),
    ).toHaveLength(0);
  });

  it('flags a missing global read-only guard', () => {
    const violations = findWriteRoleViolations(
      [],
      {},
      'providers: [{ provide: APP_GUARD, useClass: CombinedAuthGuard }]',
    );

    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain('ReadOnlyRoleGuard');
  });
});
