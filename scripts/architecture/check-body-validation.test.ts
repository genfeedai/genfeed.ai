import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyAllowances,
  createImportResolver,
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

  it.each([
    'Partial<CreateThingDto>',
    'Pick<CreateThingDto, "name">',
    'Omit<CreateThingDto, "id">',
    'Required<CreateThingDto>',
  ])('flags a body wrapped in the erased type %s', (type) => {
    expect(
      findBodyValidationViolations([controller(`@Body() body: ${type}`)]),
    ).toHaveLength(1);
  });

  it('finds a body written as `@Body ()` with a space', () => {
    expect(
      findBodyValidationViolations([controller('@Body () body: unknown')]),
    ).toHaveLength(1);
  });

  describe('imported types', () => {
    const preamble = "import { Payload, PayloadDto } from './payload';";
    const resolve = (_file: string, _specifier: string, name: string) =>
      name === 'Payload' ? ('shape' as const) : ('class' as const);

    it('flags an imported interface or alias', () => {
      expect(
        findBodyValidationViolations(
          [controller('@Body() body: Payload', preamble)],
          resolve,
        ),
      ).toHaveLength(1);
    });

    it('accepts an imported DTO class', () => {
      expect(
        findBodyValidationViolations(
          [controller('@Body() body: PayloadDto', preamble)],
          resolve,
        ),
      ).toEqual([]);
    });

    it('resolves an interface through a re-export on disk', () => {
      const root = mkdtempSync(path.join(tmpdir(), 'body-validation-'));
      try {
        mkdirSync(path.join(root, 'apps/server/api/src'), { recursive: true });
        const dir = path.join(root, 'apps/server/api/src');
        writeFileSync(
          path.join(dir, 'index.ts'),
          "export * from './types';\nexport { CreateDto as Renamed } from './dto';",
        );
        writeFileSync(
          path.join(dir, 'types.ts'),
          'export interface Shape { a: string }',
        );
        writeFileSync(path.join(dir, 'dto.ts'), 'export class CreateDto {}');
        const resolve = createImportResolver(root);
        const from = 'apps/server/api/src/example.controller.ts';
        expect(resolve(from, './index', 'Shape')).toBe('shape');
        expect(resolve(from, './index', 'Renamed')).toBe('class');
        expect(resolve(from, './index', 'CreateDto')).toBeUndefined();
        expect(resolve(from, './dto', 'CreateDto')).toBe('class');
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    });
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

  it('accepts a marker on a comment line right above the parameter', () => {
    expect(
      findBodyValidationViolations([
        {
          file: 'apps/server/api/src/example.controller.ts',
          source: `export class ExampleController {
  create(
    // body-validation-audit: ignore (parsed with zod below)
    @Body() body: unknown,
  ) {}
}`,
        },
      ]),
    ).toEqual([]);
  });

  it("does not let one parameter's marker excuse the next one", () => {
    const violations = findBodyValidationViolations([
      {
        file: 'apps/server/api/src/example.controller.ts',
        source: `export class ExampleController {
  create(
    @Body() first: unknown, // body-validation-audit: ignore
    @Body() second: unknown,
  ) {}
}`,
      },
    ]);
    expect(violations.map((violation) => violation.line)).toEqual([4]);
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
