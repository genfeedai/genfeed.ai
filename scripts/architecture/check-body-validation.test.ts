import { describe, expect, it } from 'bun:test';
import {
  applyAllowances,
  findBodyValidationViolations,
  runBodyValidationCheck,
} from './check-body-validation';

const controller = (parameter: string, preamble = '') => ({
  file: 'apps/server/api/src/example.controller.ts',
  source: `${preamble}
export class ExampleController {
  @Post()
  create(${parameter}) {}
}`,
});

describe('findBodyValidationViolations', () => {
  it.each([
    ['an interface by name', '@Body() body: ICreateThing'],
    ['unknown', '@Body() body: unknown'],
    ['any', '@Body() body: any'],
    ['Record', '@Body() body: Record<string, unknown>'],
    ['an object literal type', '@Body() body: { name: string }'],
    ['an intersection', '@Body() body: CreateThingDto & { brandId: string }'],
  ])('flags a body typed as %s', (_name, parameter) => {
    expect(findBodyValidationViolations([controller(parameter)])).toHaveLength(
      1,
    );
  });

  it('flags a body typed with an interface declared in the same file', () => {
    expect(
      findBodyValidationViolations([
        controller('@Body() body: Payload', 'interface Payload { a: string }'),
      ]),
    ).toHaveLength(1);
  });

  it('accepts a body typed with a DTO class', () => {
    expect(
      findBodyValidationViolations([
        controller('@Body() body: CreateThingDto'),
      ]),
    ).toEqual([]);
  });

  it('accepts a line marked as audited', () => {
    expect(
      findBodyValidationViolations([
        controller('@Body() body: unknown /* body-validation-audit: ignore */'),
      ]),
    ).toEqual([]);
  });

  it('ignores a parameter that is not a body', () => {
    expect(
      findBodyValidationViolations([controller('@Query() query: IQuery')]),
    ).toEqual([]);
  });
});

describe('applyAllowances', () => {
  const found = findBodyValidationViolations([
    controller('@Body() body: unknown'),
  ]);

  it('lets a listed file keep its count', () => {
    expect(
      applyAllowances(found, [
        { count: 1, file: 'apps/server/api/src/example.controller.ts' },
      ]),
    ).toEqual([]);
  });

  it('fails when a listed file gains a body', () => {
    expect(
      applyAllowances(found, [
        { count: 0, file: 'apps/server/api/src/example.controller.ts' },
      ]),
    ).toHaveLength(1);
  });

  it('fails when an allowance is higher than the file now has', () => {
    expect(
      applyAllowances(found, [
        { count: 2, file: 'apps/server/api/src/example.controller.ts' },
      ]),
    ).toHaveLength(1);
  });
});

describe('the repository', () => {
  it('has no unvalidated body outside the allowances', () => {
    expect(runBodyValidationCheck().violations).toEqual([]);
  });
});
