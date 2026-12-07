import { describe, expect, it } from 'vitest';
import { findRolesGuardViolations } from './check-roles-guard';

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
