import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  findNewUnscopedReadRoutes,
  runApiKeyRouteScopeCheck,
} from './check-api-key-route-scopes';

const rootDirs: string[] = [];

afterEach(() => {
  for (const rootDir of rootDirs.splice(0)) {
    rmSync(rootDir, { force: true, recursive: true });
  }
});

function fixture(files: Record<string, string>): string {
  const rootDir = mkdtempSync(path.join(tmpdir(), 'api-key-route-scopes-'));
  rootDirs.push(rootDir);

  for (const [file, content] of Object.entries(files)) {
    const absolutePath = path.join(rootDir, file);
    mkdirSync(path.dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, content);
  }

  return rootDir;
}

const CONTROLLER = 'apps/server/api/src/things/things.controller.ts';

describe('API-key route scope ratchet', () => {
  it('flags every mutating handler that names no scope', () => {
    const rootDir = fixture({
      [CONTROLLER]: `
        @Controller('things')
        export class ThingsController {
          @Get() list() {}
          @Post() create() {}
          @Put(':id') replace() {}
          @Patch(':id') update() {}
          @Delete(':id') remove() {}
        }
      `,
    });

    const result = runApiKeyRouteScopeCheck({ baseline: [], rootDir });

    expect(result.mutatingRouteCount).toBe(4);
    expect(result.violations.map((violation) => violation.kind)).toEqual([
      'new-unscoped-route',
      'new-unscoped-route',
      'new-unscoped-route',
      'new-unscoped-route',
    ]);
    expect(result.unscopedRoutes.map((route) => route.key)).toEqual([
      `${CONTROLLER}::ThingsController.create`,
      `${CONTROLLER}::ThingsController.remove`,
      `${CONTROLLER}::ThingsController.replace`,
      `${CONTROLLER}::ThingsController.update`,
    ]);
  });

  it('accepts a scope on the handler, a scope on the class and an explicit read marker', () => {
    const rootDir = fixture({
      [CONTROLLER]: `
        @Controller('things')
        export class ThingsController {
          @Post()
          @RequiredScopes(ApiKeyScope.IMAGES_CREATE)
          create() {}

          @Post('preview')
          @ApiKeyReadAccess()
          preview() {}
        }

        @Controller('admin-things')
        @RequiredScopes(ApiKeyScope.ADMIN)
        export class AdminThingsController {
          @Delete(':id') remove() {}
        }
      `,
    });

    const result = runApiKeyRouteScopeCheck({ baseline: [], rootDir });

    expect(result.mutatingRouteCount).toBe(3);
    expect(result.violations).toEqual([]);
  });

  it('accepts a baselined handler and fails the day it gains a scope', () => {
    const key = `${CONTROLLER}::ThingsController.create`;
    const unscoped = fixture({
      [CONTROLLER]: `
        @Controller('things')
        export class ThingsController {
          @Post() create() {}
        }
      `,
    });
    const scoped = fixture({
      [CONTROLLER]: `
        @Controller('things')
        export class ThingsController {
          @Post()
          @RequiredScopes(ApiKeyScope.IMAGES_CREATE)
          create() {}
        }
      `,
    });

    expect(
      runApiKeyRouteScopeCheck({ baseline: [key], rootDir: unscoped })
        .violations,
    ).toEqual([]);
    expect(
      runApiKeyRouteScopeCheck({ baseline: [key], rootDir: scoped }).violations,
    ).toEqual([
      {
        entry: key,
        kind: 'stale-baseline-entry',
        message: expect.stringContaining('only shrinks'),
      },
    ]);
  });

  it('ignores classes that are not controllers', () => {
    const rootDir = fixture({
      [CONTROLLER]: `
        export class Helper {
          @Post() create() {}
        }
      `,
    });

    expect(
      runApiKeyRouteScopeCheck({ baseline: [], rootDir }).mutatingRouteCount,
    ).toBe(0);
  });
  describe('@Public() routes', () => {
    it('skips a handler marked public and still flags its unmarked neighbours', () => {
      const rootDir = fixture({
        [CONTROLLER]: `
          @Controller('things')
          export class ThingsController {
            @Public()
            @Post('hook') receive() {}
            @Post() create() {}
            @Delete(':id') remove() {}
          }
        `,
      });

      const result = runApiKeyRouteScopeCheck({ baseline: [], rootDir });

      expect(result.mutatingRouteCount).toBe(3);
      expect(result.unscopedRoutes.map((route) => route.key)).toEqual([
        `${CONTROLLER}::ThingsController.create`,
        `${CONTROLLER}::ThingsController.remove`,
      ]);
    });

    it('skips every handler of a public controller', () => {
      const rootDir = fixture({
        [CONTROLLER]: `
          @Controller('hooks')
          @Public()
          export class HooksController {
            @Post() receive() {}
            @Patch(':id') update() {}
          }
        `,
      });

      const result = runApiKeyRouteScopeCheck({ baseline: [], rootDir });

      expect(result.mutatingRouteCount).toBe(2);
      expect(result.violations).toEqual([]);
    });

    it('does not skip a public route that also runs the API-key guard', () => {
      const rootDir = fixture({
        [CONTROLLER]: `
          @Controller('things')
          export class ThingsController {
            @Public()
            @UseGuards(ApiKeyAuthGuard)
            @Post('keyed') keyed() {}
            @Public()
            @Post('open') open() {}
          }

          @Controller('keyed')
          @Public()
          @UseGuards(AdminApiKeyGuard, ApiKeyAuthGuard)
          export class KeyedController {
            @Post() create() {}
          }
        `,
      });

      const result = runApiKeyRouteScopeCheck({ baseline: [], rootDir });

      expect(result.unscopedRoutes.map((route) => route.key)).toEqual([
        `${CONTROLLER}::KeyedController.create`,
        `${CONTROLLER}::ThingsController.keyed`,
      ]);
    });

    it('fails a baseline entry for a route that is now public', () => {
      const rootDir = fixture({
        [CONTROLLER]: `
          @Controller('hooks')
          export class HooksController {
            @Public()
            @Post() receive() {}
          }
        `,
      });
      const key = `${CONTROLLER}::HooksController.receive`;

      expect(
        runApiKeyRouteScopeCheck({ baseline: [key], rootDir }).violations,
      ).toEqual([
        {
          entry: key,
          kind: 'stale-baseline-entry',
          message: expect.stringContaining('only shrinks'),
        },
      ]);
    });
  });

  describe('read routes', () => {
    const OLD = `
      @Controller('things')
      export class ThingsController {
        @Get() list() {}
        @Get(':id')
        @RequiredScopes(ApiKeyScope.IMAGES_READ)
        read() {}
      }
    `;
    const newReads = (
      content: string,
      base: string | null,
      renames?: ReadonlyMap<string, string>,
    ) =>
      findNewUnscopedReadRoutes({
        readBase: (file) =>
          file === (renames ? 'old.controller.ts' : CONTROLLER) ? base : null,
        renames,
        rootDir: fixture({ [CONTROLLER]: content }),
      }).map((route) => route.key.split('::')[1]);

    it('leaves a read the base already had without a scope', () => {
      expect(newReads(OLD, OLD)).toEqual([]);
    });

    it.each(['Get', 'Head', 'Sse', 'All'])(
      'fails a new @%s() handler that names no scope',
      (method) => {
        const added = OLD.replace(
          '@Get() list() {}',
          `@Get() list() {}\n@${method}('export') exportAll() {}`,
        );

        expect(newReads(added, OLD)).toEqual(['ThingsController.exportAll']);
      },
    );

    it('fails a read that loses its scope', () => {
      const unscoped = OLD.replace(
        '@RequiredScopes(ApiKeyScope.IMAGES_READ)',
        '',
      );

      expect(newReads(unscoped, OLD)).toEqual(['ThingsController.read']);
    });

    it('fails every unscoped read of a new controller', () => {
      expect(newReads(OLD, null)).toEqual(['ThingsController.list']);
    });

    it('follows a controller to its new path', () => {
      expect(
        newReads(OLD, OLD, new Map([['old.controller.ts', CONTROLLER]])),
      ).toEqual([]);
    });

    it.each([
      '@RequiredScopes(ApiKeyScope.IMAGES_READ)',
      '@LibraryReadScopes()',
      '@BrandReadScopes()',
      '@ApiKeyReadAccess()',
      '@Public()',
    ])('accepts a new read marked %s', (decorator) => {
      const added = OLD.replace(
        '@Get() list() {}',
        `@Get() list() {}\n@Get('export') ${decorator} exportAll() {}`,
      );

      expect(newReads(added, OLD)).toEqual([]);
    });
  });
});
