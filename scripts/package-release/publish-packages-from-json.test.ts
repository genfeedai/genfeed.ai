import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assertCleanWorkingTree,
  assertMasterPublication,
  collectModuleSpecifiers,
  normalizeReleaseRequests,
  publishPlannedPackages,
  registryAction,
  rewriteDistForNodeResolution,
  sortReleaseRequests,
  validatePackedPackage,
  waitForRegistryContent,
} from '../publish-packages-from-json.mjs';

describe('publish package release planning', () => {
  it('requires exact PR-merged versions and rejects live bump requests', () => {
    const inventory = inventoryFor([
      packageEntry('packages/contracts', '@genfeedai/contracts', '2.3.2'),
    ]);

    expect(() =>
      normalizeReleaseRequests(
        [{ bump: 'patch', path: 'packages/contracts' }],
        inventory,
      ),
    ).toThrow('version changes must merge through a PR');
    expect(() =>
      normalizeReleaseRequests(
        [{ path: 'packages/contracts', version: '2.3.3' }],
        inventory,
      ),
    ).toThrow('master contains 2.3.2');
  });

  it('rejects paths outside the direct OSS packages directory', () => {
    const inventory = inventoryFor([]);
    expect(() =>
      normalizeReleaseRequests(
        [{ path: 'apps/server/api', version: '1.0.0' }],
        inventory,
      ),
    ).toThrow('must be a direct package directory under packages/');
  });

  it('sorts requests dependency-first regardless of input order', () => {
    const enums = packageEntry(
      'packages/contracts',
      '@genfeedai/contracts',
      '2.3.2',
    );
    const helpers = packageEntry(
      'packages/helpers',
      '@genfeedai/helpers',
      '2.2.9',
      { '@genfeedai/contracts': 'workspace:*' },
    );
    const cli = packageEntry('packages/cli', '@genfeedai/cli', '0.6.0', {
      '@genfeedai/helpers': 'workspace:*',
      '@genfeedai/contracts': 'workspace:*',
    });
    const inventory = inventoryFor([cli, helpers, enums]);
    const requests = normalizeReleaseRequests(
      [
        { path: cli.path, version: cli.pkg.version },
        { path: helpers.path, version: helpers.pkg.version },
        { path: enums.path, version: enums.pkg.version },
      ],
      inventory,
    );

    expect(
      sortReleaseRequests(requests, inventory).map((entry) => entry.name),
    ).toEqual(['@genfeedai/contracts', '@genfeedai/helpers', '@genfeedai/cli']);
  });

  it('rejects dependency cycles before any build or publish', () => {
    const first = packageEntry('packages/first', '@genfeedai/first', '1.0.0', {
      '@genfeedai/second': 'workspace:*',
    });
    const second = packageEntry(
      'packages/second',
      '@genfeedai/second',
      '1.0.0',
      { '@genfeedai/first': 'workspace:*' },
    );
    const inventory = inventoryFor([first, second]);
    const requests = normalizeReleaseRequests(
      [
        { path: first.path, version: first.pkg.version },
        { path: second.path, version: second.pkg.version },
      ],
      inventory,
    );

    expect(() => sortReleaseRequests(requests, inventory)).toThrow(
      'dependency cycle',
    );
  });

  it('validates resolved workspace versions and packed entry points', () => {
    const dependency = packageEntry(
      'packages/contracts',
      '@genfeedai/contracts',
      '2.3.2',
    );
    const request = packageEntry(
      'packages/helpers',
      '@genfeedai/helpers',
      '2.2.9',
      { '@genfeedai/contracts': 'workspace:*' },
    );
    const inventory = inventoryFor([dependency, request]);

    expect(() =>
      validatePackedPackage({
        archiveFiles: [
          'package/LICENSE',
          'package/package.json',
          'package/dist/index.d.ts',
          'package/dist/index.js',
        ],
        inventory,
        packedManifest: {
          dependencies: { '@genfeedai/contracts': 'workspace:*' },
          exports: {
            '.': {
              default: './dist/index.js',
              types: './dist/index.d.ts',
            },
          },
          name: request.pkg.name,
          version: request.pkg.version,
        },
        request: {
          ...request,
          name: request.pkg.name,
          version: request.pkg.version,
        },
      }),
    ).toThrow('retained workspace:*');
  });

  it('requires a license payload in every tarball', () => {
    const request = packageEntry(
      'packages/contracts',
      '@genfeedai/contracts',
      '2.3.2',
    );
    const inventory = inventoryFor([request]);

    expect(() =>
      validatePackedPackage({
        archiveFiles: ['package/package.json', 'package/dist/index.js'],
        inventory,
        packedManifest: {
          name: request.pkg.name,
          version: request.pkg.version,
        },
        request: {
          ...request,
          name: request.pkg.name,
          version: request.pkg.version,
        },
      }),
    ).toThrow('tarball is missing LICENSE');
  });

  it('rejects platform metadata from repacked tarballs', () => {
    const request = packageEntry(
      'packages/contracts',
      '@genfeedai/contracts',
      '2.3.2',
    );
    const inventory = inventoryFor([request]);

    expect(() =>
      validatePackedPackage({
        archiveFiles: [
          'package/LICENSE',
          'package/._LICENSE',
          'package/package.json',
        ],
        inventory,
        packedManifest: {
          name: request.pkg.name,
          version: request.pkg.version,
        },
        request: {
          ...request,
          name: request.pkg.name,
          version: request.pkg.version,
        },
      }),
    ).toThrow('tarball includes macOS metadata');
  });

  it('rejects non-ignored untracked files before artifact preparation', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'package-release-git-'));
    try {
      writeFileSync(path.join(root, 'tracked.txt'), 'tracked\n');
      execFileSync('git', ['init', '--quiet'], { cwd: root });
      execFileSync('git', ['add', 'tracked.txt'], { cwd: root });
      execFileSync(
        'git',
        [
          '-c',
          'user.name=Package Test',
          '-c',
          'user.email=package-test@example.com',
          'commit',
          '--quiet',
          '-m',
          'fixture',
        ],
        { cwd: root },
      );

      expect(() => assertCleanWorkingTree(root)).not.toThrow();
      mkdirSync(path.join(root, 'packages', 'fixture', 'src'), {
        recursive: true,
      });
      writeFileSync(
        path.join(root, 'packages', 'fixture', 'src', 'injected.ts'),
        'export const injected = true;\n',
      );
      expect(() => assertCleanWorkingTree(root)).toThrow('untracked files');
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('publishes the dispatched release SHA after master advances past it', () => {
    const fixture = createMasterFixture();
    try {
      const releaseSha = fixture.commit('release');
      fixture.push();
      expect(() =>
        assertMasterPublication(fixture.root, releaseSha, {
          dispatchSha: releaseSha,
        }),
      ).not.toThrow();

      fixture.advanceRemoteMaster('merged after dispatch');
      expect(() =>
        assertMasterPublication(fixture.root, releaseSha, {
          dispatchSha: releaseSha,
        }),
      ).not.toThrow();
    } finally {
      fixture.cleanup();
    }
  });

  it('refuses a release SHA that is no longer on master', () => {
    const fixture = createMasterFixture();
    try {
      fixture.commit('base');
      fixture.push();
      const offMasterSha = fixture.commit('never merged');
      expect(() =>
        assertMasterPublication(fixture.root, offMasterSha, {
          dispatchSha: offMasterSha,
        }),
      ).toThrow('to remain on origin/master');
    } finally {
      fixture.cleanup();
    }
  });

  it('refuses a source other than the dispatched release SHA', () => {
    const fixture = createMasterFixture();
    try {
      const dispatchSha = fixture.commit('dispatched');
      const laterSha = fixture.commit('later master');
      fixture.push();
      expect(() =>
        assertMasterPublication(fixture.root, laterSha, { dispatchSha }),
      ).toThrow('requires the dispatched release commit');
      expect(() =>
        assertMasterPublication(fixture.root, laterSha, {
          dispatchSha: undefined,
        }),
      ).toThrow('requires the dispatched release commit');
      expect(() =>
        assertMasterPublication(fixture.root, dispatchSha, { dispatchSha }),
      ).toThrow('release plan was built from');
    } finally {
      fixture.cleanup();
    }
  });

  it('resumes only when an existing registry tarball matches the plan', () => {
    expect(registryAction('sha256-matching', null)).toBe('publish');
    expect(registryAction('sha256-matching', 'sha256-matching')).toBe('skip');
    expect(() => registryAction('sha256-expected', 'sha256-different')).toThrow(
      'does not match the plan',
    );
  });

  it('retries tarball verification while a published version propagates', () => {
    const attempts: string[] = [];
    const delays: number[] = [];

    expect(() =>
      waitForRegistryContent('@genfeedai/create@0.2.0', 'sha256-matching', {
        attempts: 3,
        delaySeconds: 1,
        npmViewFn: () => ({ version: '0.2.0' }),
        packRegistryVersionFn: (packageSpec: string) => {
          attempts.push(packageSpec);
          if (attempts.length === 1) {
            throw new Error(`npm pack ${packageSpec} failed`);
          }
          return 'sha256-matching';
        },
        sleepFn: (seconds: number) => delays.push(seconds),
      }),
    ).not.toThrow();
    expect(attempts).toEqual([
      '@genfeedai/create@0.2.0',
      '@genfeedai/create@0.2.0',
    ]);
    expect(delays).toEqual([1]);
  });

  it('fails immediately when propagated tarball content is unexpected', () => {
    const delays: number[] = [];

    expect(() =>
      waitForRegistryContent('@genfeedai/create@0.2.0', 'sha256-expected', {
        npmViewFn: () => ({ version: '0.2.0' }),
        packRegistryVersionFn: () => 'sha256-different',
        sleepFn: (seconds: number) => delays.push(seconds),
      }),
    ).toThrow('unexpected tarball content');
    expect(delays).toEqual([]);
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, 1.5])(
    'rejects invalid registry verification attempts: %s',
    (attempts) => {
      expect(() =>
        waitForRegistryContent('fixture@1.0.0', 'sha256-expected', {
          attempts,
        }),
      ).toThrow('attempts must be a positive integer');
    },
  );

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects invalid registry verification delay: %s',
    (delaySeconds) => {
      expect(() =>
        waitForRegistryContent('fixture@1.0.0', 'sha256-expected', {
          delaySeconds,
        }),
      ).toThrow('delaySeconds must be a non-negative number');
    },
  );

  describe('publishing a plan when npm stages versions for approval', () => {
    const plan = {
      packages: [
        release('@genfeedai/contracts', '0.3.0'),
        release('@genfeedai/helpers', '2.3.0'),
        release('@genfeedai/ui', '2.1.0'),
      ],
    };

    function release(name: string, version: string) {
      return {
        contentDigest: `sha256-${name}`,
        integrity: `integrity-${name}`,
        name,
        tarball: `${name.split('/')[1]}-${version}.tgz`,
        version,
      };
    }

    function publishWith(overrides: Record<string, unknown>) {
      const published: string[] = [];
      const readbackOptions: unknown[] = [];
      const statuses = plan.packages.map((entry) => ({
        ...entry,
        status: 'pending',
      }));
      const run = () =>
        publishPlannedPackages({
          archiveIntegrityFn: (tarballPath: string) =>
            `integrity-@genfeedai/${path.basename(tarballPath).split('-')[0]}`,
          npmPublishFn: (tarballPath: string) => {
            published.push(path.basename(tarballPath));
            return 'accepted';
          },
          npmViewFn: () => null,
          plan,
          statuses,
          waitForRegistryContentFn: (
            _spec: string,
            _digest: string,
            options: unknown,
          ) => {
            readbackOptions.push(options);
          },
          ...overrides,
        });
      return { published, readbackOptions, run, statuses };
    }

    function notReadable() {
      return waitForRegistryContent('fixture@1.0.0', 'sha256-x', {
        attempts: 1,
        npmViewFn: () => null,
        sleepFn: () => undefined,
      });
    }

    it('publishes and verifies every package when npm makes them live', () => {
      const { published, run, statuses } = publishWith({});

      run();

      expect(published).toEqual([
        'contracts-0.3.0.tgz',
        'helpers-2.3.0.tgz',
        'ui-2.1.0.tgz',
      ]);
      expect(statuses.map(({ status }) => status)).toEqual([
        'published',
        'published',
        'published',
      ]);
    });

    it('stages the rest after one package is already staged, then fails naming it', () => {
      const { published, run, statuses } = publishWith({
        npmPublishFn: (tarballPath: string) => {
          published.push(path.basename(tarballPath));
          return tarballPath.includes('contracts') ? 'staged' : 'accepted';
        },
      });

      expect(run).toThrow(
        '1 package(s) are not live on npm: @genfeedai/contracts@0.3.0 (staged)',
      );
      expect(published).toEqual([
        'contracts-0.3.0.tgz',
        'helpers-2.3.0.tgz',
        'ui-2.1.0.tgz',
      ]);
      expect(statuses.map(({ status }) => status)).toEqual([
        'staged',
        'published',
        'published',
      ]);
    });

    it('looks briefly at later packages once one was not readable after the full wait', () => {
      const { published, readbackOptions, run, statuses } = publishWith({
        waitForRegistryContentFn: (
          _spec: string,
          _digest: string,
          options: unknown,
        ) => {
          readbackOptions.push(options);
          if (readbackOptions.length === 1) notReadable();
        },
      });

      expect(run).toThrow('@genfeedai/contracts@0.3.0 (not-live)');
      expect(published).toHaveLength(3);
      expect(readbackOptions).toEqual([{}, { attempts: 6 }, { attempts: 6 }]);
      expect(statuses.map(({ status }) => status)).toEqual([
        'not-live',
        'published',
        'published',
      ]);
    });

    it('does not ask for an approval when only the tarball could not be downloaded', () => {
      const { run, statuses } = publishWith({
        waitForRegistryContentFn: (spec: string, digest: string) => {
          if (!spec.includes('contracts')) return;
          waitForRegistryContent(spec, digest, {
            attempts: 1,
            npmViewFn: () => ({ version: '0.3.0' }),
            packRegistryVersionFn: () => {
              throw new Error('npm error code ENOENT');
            },
          });
        },
      });

      let message = '';
      try {
        run();
      } catch (error) {
        message = (error as Error).message;
      }

      expect(message).toContain(
        'content could not be checked: @genfeedai/contracts@0.3.0 (tarball-unverified)',
      );
      expect(message).not.toContain("maintainer's approval");
      expect(statuses.map(({ status }) => status)).toEqual([
        'tarball-unverified',
        'published',
        'published',
      ]);
    });

    it('stops at once when a published tarball does not match the plan', () => {
      const { published, run } = publishWith({
        waitForRegistryContentFn: () => {
          throw new Error(
            '@genfeedai/contracts@0.3.0 reached npm with unexpected tarball content',
          );
        },
      });

      expect(run).toThrow('unexpected tarball content');
      expect(published).toEqual(['contracts-0.3.0.tgz']);
    });

    it('skips a live version whose tarball matches the plan and publishes the rest', () => {
      const { published, run, statuses } = publishWith({
        npmViewFn: (spec: string) =>
          spec === '@genfeedai/contracts@0.3.0' ? { version: '0.3.0' } : null,
        packRegistryVersionFn: () => 'sha256-@genfeedai/contracts',
      });

      run();

      expect(published).toEqual(['helpers-2.3.0.tgz', 'ui-2.1.0.tgz']);
      expect(statuses.map(({ status }) => status)).toEqual([
        'already-published',
        'published',
        'published',
      ]);
    });
  });

  it('rewrites built dist for strict Node resolution at publish time', () => {
    const packageDir = mkdtempSync(path.join(tmpdir(), 'publish-rewrite-'));
    try {
      mkdirSync(path.join(packageDir, 'dist'));
      writeFileSync(
        path.join(packageDir, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            baseUrl: '.',
            outDir: 'dist',
            paths: { '@fixture/*': ['src/*'] },
            rootDir: 'src',
          },
        }),
      );
      writeFileSync(
        path.join(packageDir, 'dist', 'index.js'),
        "import { util } from './util';\nimport { aliased } from '@fixture/aliased';\nexport { aliased, util };\n",
      );
      writeFileSync(
        path.join(packageDir, 'dist', 'util.js'),
        'export const util = 1;\n',
      );
      writeFileSync(
        path.join(packageDir, 'dist', 'aliased.js'),
        'export const aliased = 2;\n',
      );

      const result = rewriteDistForNodeResolution(packageDir);

      expect(result?.changedFiles).toBe(1);
      const rewritten = readFileSync(
        path.join(packageDir, 'dist', 'index.js'),
        'utf8',
      );
      expect(rewritten).toContain("from './util.js'");
      expect(rewritten).toContain("from './aliased.js'");
    } finally {
      rmSync(packageDir, { force: true, recursive: true });
    }
  });

  it('skips the publish-time rewrite when a package builds no dist', () => {
    const packageDir = mkdtempSync(path.join(tmpdir(), 'publish-no-dist-'));
    try {
      expect(rewriteDistForNodeResolution(packageDir)).toBeNull();
    } finally {
      rmSync(packageDir, { force: true, recursive: true });
    }
  });

  it('reads real module specifiers without treating bundled strings as imports', () => {
    const source = `
      import value from 'declared-package';
      export { other } from './other.js';
      const lazy = import('lazy-package');
      const common = require('common-package');
      const bundled = "return import('not-a-real-import')";
      const help = 'import command from "not-a-real-import-either"';
    `;

    expect(collectModuleSpecifiers(source)).toEqual([
      'declared-package',
      './other.js',
      'lazy-package',
      'common-package',
    ]);
  });

  it('reads declaration imports without matching comments or string literal types', () => {
    const source = `
      import type { Foo } from './foo.js';
      import type { RefObject } from 'react';
      export type { Bar } from "bar-package";
      export type Lazy = import('lazy-package').Lazy;
      /** Sent from "Brand" on the shared domain, never "captured empty". */
      export type DataAction = 'copy' | 'paste' | 'import' | 'export';
    `;

    expect(collectModuleSpecifiers(source, 'dist/types/input.d.ts')).toEqual([
      './foo.js',
      'react',
      'bar-package',
      'lazy-package',
    ]);
  });

  it('parses non-strict CommonJS files as scripts', () => {
    const source = "with ({}) { require('common-package'); }";

    expect(collectModuleSpecifiers(source, 'dist/index.cjs')).toEqual([
      'common-package',
    ]);
  });
});

function createMasterFixture() {
  const fixtureRoot = mkdtempSync(
    path.join(tmpdir(), 'package-release-master-'),
  );
  const remote = path.join(fixtureRoot, 'origin.git');
  const root = path.join(fixtureRoot, 'checkout');
  const peer = path.join(fixtureRoot, 'peer');
  const git = (cwd: string, args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Package Test',
        '-c',
        'user.email=package-test@example.com',
        ...args,
      ],
      { cwd, encoding: 'utf8' },
    ).trim();
  let commitCount = 0;

  mkdirSync(root);
  git(fixtureRoot, ['init', '--quiet', '--bare', remote]);
  git(root, ['init', '--quiet', '--initial-branch=master']);
  git(root, ['remote', 'add', 'origin', remote]);

  return {
    advanceRemoteMaster(message: string) {
      git(fixtureRoot, [
        'clone',
        '--quiet',
        '--branch',
        'master',
        remote,
        peer,
      ]);
      git(peer, ['commit', '--quiet', '--allow-empty', '-m', message]);
      git(peer, ['push', '--quiet', 'origin', 'HEAD:master']);
    },
    cleanup() {
      rmSync(fixtureRoot, { force: true, recursive: true });
    },
    commit(message: string) {
      commitCount += 1;
      writeFileSync(path.join(root, 'tracked.txt'), `${commitCount}\n`);
      git(root, ['add', 'tracked.txt']);
      git(root, ['commit', '--quiet', '-m', message]);
      return git(root, ['rev-parse', 'HEAD']);
    },
    push() {
      git(root, ['push', '--quiet', 'origin', 'HEAD:master']);
    },
    root,
  };
}

function packageEntry(
  packagePath: string,
  name: string,
  version: string,
  dependencies: Record<string, string> = {},
) {
  return {
    manifestPath: `${packagePath}/package.json`,
    packageDir: packagePath,
    path: packagePath,
    pkg: {
      dependencies,
      name,
      publishConfig: { access: 'public' },
      version,
    },
  };
}

function inventoryFor(packages: ReturnType<typeof packageEntry>[]) {
  return {
    byName: new Map(packages.map((entry) => [entry.pkg.name, entry])),
    byPath: new Map(packages.map((entry) => [entry.path, entry])),
    packages,
  };
}
