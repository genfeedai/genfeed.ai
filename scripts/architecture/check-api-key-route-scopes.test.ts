import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runApiKeyRouteScopeCheck } from './check-api-key-route-scopes';

const CONTROLLER = 'apps/server/api/src/things/things.controller.ts';

const rootDirs: string[] = [];

afterEach(() => {
  for (const rootDir of rootDirs.splice(0)) {
    rmSync(rootDir, { force: true, recursive: true });
  }
});

function check(content: string) {
  const rootDir = mkdtempSync(path.join(tmpdir(), 'api-key-route-scopes-'));
  rootDirs.push(rootDir);
  const absolutePath = path.join(rootDir, CONTROLLER);
  mkdirSync(path.dirname(absolutePath), { recursive: true });
  writeFileSync(absolutePath, content);

  return runApiKeyRouteScopeCheck({ rootDir });
}

function undeclaredNames(content: string): string[] {
  return check(content).undeclaredRoutes.map((route) => route.name);
}

describe('API-key route declarations', () => {
  it.each([
    'All',
    'Delete',
    'Get',
    'Head',
    'Options',
    'Patch',
    'Post',
    'Put',
    'Sse',
  ])('fails a @%s() handler that declares nothing', (method) => {
    const result = check(
      `@Controller('things')\nexport class ThingsController {\n  @${method}() handle() {}\n}\n`,
    );

    expect(result.routeCount).toBe(1);
    expect(result.undeclaredRoutes).toEqual([
      { file: CONTROLLER, line: 3, name: 'ThingsController.handle' },
    ]);
  });

  it.each([
    '@RequiredScopes(ApiKeyScope.IMAGES_READ)',
    '@LibraryReadScopes()',
    '@BrandReadScopes()',
    '@ApiKeyReadAccess()',
    '@Public()',
  ])('accepts %s on the handler or on the class', (decorator) => {
    expect(
      undeclaredNames(`
        @Controller('things')
        export class ThingsController {
          @Get() ${decorator} list() {}
        }

        @Controller('others')
        ${decorator}
        export class OthersController {
          @Get() list() {}
        }
      `),
    ).toEqual([]);
  });

  it('flags only the handler that declares nothing', () => {
    expect(
      undeclaredNames(`
        @Controller('things')
        export class ThingsController {
          @Public() @Post('hook') receive() {}
          @RequiredScopes(ApiKeyScope.IMAGES_READ) @Get() list() {}
          @Get('export') exportAll() {}
        }
      `),
    ).toEqual(['ThingsController.exportAll']);
  });

  it('does not accept @RequiredScopes() without a scope', () => {
    expect(
      undeclaredNames(`
        @Controller('things')
        export class ThingsController {
          @Get() @RequiredScopes() list() {}
        }

        @Controller('others')
        @RequiredScopes()
        export class OthersController {
          @Get() list() {}
        }
      `),
    ).toEqual(['ThingsController.list', 'OthersController.list']);
  });

  it('does not accept @Public() when the key guard runs at either level', () => {
    expect(
      undeclaredNames(`
        @Controller('same')
        export class SameLevelController {
          @Public() @UseGuards(ApiKeyAuthGuard) @Post() keyed() {}
        }

        @Controller('class-guard')
        @UseGuards(OtherGuard, ApiKeyAuthGuard)
        export class ClassGuardController {
          @Public() @Post() keyed() {}
        }

        @Controller('class-public')
        @Public()
        export class ClassPublicController {
          @UseGuards(ApiKeyAuthGuard) @Post() keyed() {}
          @Post('open') open() {}
        }
      `),
    ).toEqual([
      'SameLevelController.keyed',
      'ClassGuardController.keyed',
      'ClassPublicController.keyed',
    ]);
  });

  it('ignores classes that are not controllers', () => {
    expect(
      check('export class Helper {\n  @Post() create() {}\n}\n').routeCount,
    ).toBe(0);
  });
});
