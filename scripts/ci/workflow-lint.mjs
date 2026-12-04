#!/usr/bin/env node
/**
 * Lint the GitHub Actions workflows for syntax and security.
 *
 *   node scripts/ci/workflow-lint.mjs
 *
 * Runs two pinned tools over `.github/`, both offline (no GitHub API calls, so
 * no token and the same result on a fork pull request):
 *   - actionlint: workflow syntax, expressions, shell and `needs` mistakes.
 *     Configured by `.github/actionlint.yaml`.
 *   - zizmor: injection, token scope, unsafe triggers, cache poisoning.
 *     Configured by `.github/zizmor.yml`.
 *
 * Every deliberate exception lives in those two files with a reason. A new
 * finding is fixed in the workflow, not added there.
 *
 * Everything is pinned and verified by checksum, so the result does not depend
 * on what a runner or a laptop happens to have installed. actionlint also runs
 * ShellCheck over every `run:` script, and what that reports changes with the
 * ShellCheck version, so the pinned one is passed explicitly. actionlint comes
 * from its GitHub release archive; zizmor and ShellCheck come from PyPI wheels
 * installed with `pip --require-hashes` into a venv cached under
 * ~/.cache/genfeed-workflow-lint, so the script needs `python3` with `venv` and
 * nothing else beyond Node. Pyflakes is off: no workflow has a Python step.
 *
 * Bump a pin by changing the version and the checksums together; the tests in
 * workflow-lint.test.mjs refuse a version with missing checksums.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ACTIONLINT_VERSION = '1.7.12';

/** sha256 of `actionlint_<version>_<os>_<arch>.tar.gz`, from the release's checksums file. */
export const ACTIONLINT_SHA256 = {
  darwin_amd64:
    '5b44c3bc2255115c9b69e30efc0fecdf498fdb63c5d58e17084fd5f16324c644',
  darwin_arm64:
    'aba9ced2dee8d27fecca3dc7feb1a7f9a52caefa1eb46f3271ea66b6e0e6953f',
  linux_amd64:
    '8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8',
  linux_arm64:
    '325e971b6ba9bfa504672e29be93c24981eeb1c07576d730e9f7c8805afff0c6',
};

export const ZIZMOR_VERSION = '1.33.1';

/** sha256 of every PyPI wheel for the platforms we run on; pip picks the one that fits. */
export const ZIZMOR_WHEEL_SHA256 = [
  'f4458e4d845075a2238aee01874d1fbab4e4ba3983d844415dcb4f7bcd61ee08', // macosx x86_64
  'eaaeb5c4c4947fe4a29d69e90f45cd31bd68a7cb99f3171e4d32199761cb8aba', // macosx arm64
  '0927b0f2f86d67a98444ae7fe2529963e29ffc3acff73e588f479f33361c926c', // manylinux aarch64
  '49eb92a95347e7da58c3123e4d5b297dbb6fe8ecc328e9db68df14c08e25e151', // manylinux x86_64
  '3ed1dba4e9bbe590515a35359abbbe926c9cbd5f5fe52eb2f7e791250bdc536f', // musllinux aarch64
  '05d49c0ba1ba20531b1abe24d839dac3a6d5600d81944547015195d7cfccf336', // musllinux x86_64
];

export const SHA256_PATTERN = /^[0-9a-f]{64}$/u;
const REPOSITORY_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);

export function actionlintPlatform(
  platform = process.platform,
  arch = process.arch,
) {
  const os = { darwin: 'darwin', linux: 'linux' }[platform];
  const cpu = { arm64: 'arm64', x64: 'amd64' }[arch];
  if (!os || !cpu) {
    throw new Error(
      `workflow-lint: no pinned actionlint build for ${platform}/${arch}. Install actionlint ${ACTIONLINT_VERSION} yourself.`,
    );
  }
  return `${os}_${cpu}`;
}

export function actionlintArchiveUrl(platformKey) {
  return `https://github.com/rhysd/actionlint/releases/download/v${ACTIONLINT_VERSION}/actionlint_${ACTIONLINT_VERSION}_${platformKey}.tar.gz`;
}

export const SHELLCHECK_VERSION = '0.11.0.1';

/** sha256 of every shellcheck-py wheel for the platforms we run on. */
export const SHELLCHECK_WHEEL_SHA256 = [
  'b6a3fee28efda2e16e38d6e6d59faf7224300256456639727370d404730849e8', // macosx x86_64
  '6b88d0a244c82ed07e06a53e444da841f69330ca59ae15d4a66c391655dae7a0', // macosx arm64
  '1b274df81de5b000ff78db433e7328b87e52e3c38481c60f8e488c3095beef05', // manylinux x86_64
];

function pinned(name, version, hashes) {
  return [
    `${name}==${version}`,
    ...hashes.map((hash) => `    --hash=sha256:${hash}`),
  ].join(' \\\n');
}

/** The venv's requirements file: every package pinned, every wheel hashed. */
export function toolRequirements() {
  return `${[
    pinned('zizmor', ZIZMOR_VERSION, ZIZMOR_WHEEL_SHA256),
    pinned('shellcheck-py', SHELLCHECK_VERSION, SHELLCHECK_WHEEL_SHA256),
  ].join('\n')}\n`;
}

export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function cacheRoot() {
  return path.join(homedir(), '.cache', 'genfeed-workflow-lint');
}

function versionOf(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (result.error || result.status !== 0) return null;
  return `${result.stdout}${result.stderr}`;
}

async function resolveActionlint() {
  const onPath = versionOf('actionlint', ['-version']);
  if (onPath?.split('\n')[0]?.trim() === ACTIONLINT_VERSION)
    return 'actionlint';

  const platformKey = actionlintPlatform();
  const directory = path.join(
    cacheRoot(),
    `actionlint-${ACTIONLINT_VERSION}-${platformKey}`,
  );
  const binary = path.join(directory, 'actionlint');
  if (existsSync(binary)) return binary;

  const url = actionlintArchiveUrl(platformKey);
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok) {
    throw new Error(
      `workflow-lint: downloading ${url} failed with HTTP ${response.status}.`,
    );
  }
  const archive = Buffer.from(await response.arrayBuffer());
  const actual = sha256(archive);
  if (actual !== ACTIONLINT_SHA256[platformKey]) {
    throw new Error(
      `workflow-lint: ${url} has sha256 ${actual}, expected ${ACTIONLINT_SHA256[platformKey]}.`,
    );
  }
  mkdirSync(directory, { recursive: true });
  const scratch = mkdtempSync(path.join(tmpdir(), 'actionlint-'));
  try {
    const archivePath = path.join(scratch, 'actionlint.tar.gz');
    writeFileSync(archivePath, archive);
    execFileSync('tar', ['-xzf', archivePath, '-C', directory, 'actionlint']);
  } finally {
    rmSync(scratch, { force: true, recursive: true });
  }
  chmodSync(binary, 0o755);
  return binary;
}

function resolveVenvTools() {
  const directory = path.join(
    cacheRoot(),
    `venv-zizmor-${ZIZMOR_VERSION}-shellcheck-${SHELLCHECK_VERSION}`,
  );
  const tools = {
    shellcheck: path.join(directory, 'bin', 'shellcheck'),
    zizmor: path.join(directory, 'bin', 'zizmor'),
  };
  if (existsSync(tools.zizmor) && existsSync(tools.shellcheck)) return tools;

  mkdirSync(cacheRoot(), { recursive: true });
  rmSync(directory, { force: true, recursive: true });
  execFileSync('python3', ['-m', 'venv', directory], { stdio: 'inherit' });
  const requirements = path.join(directory, 'requirements.txt');
  writeFileSync(requirements, toolRequirements());
  execFileSync(
    path.join(directory, 'bin', 'pip'),
    [
      'install',
      '--quiet',
      '--disable-pip-version-check',
      '--only-binary=:all:',
      '--require-hashes',
      '-r',
      requirements,
    ],
    { stdio: 'inherit' },
  );
  return tools;
}

function run(label, command, args) {
  console.log(`[workflow-lint] ${label}: ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, {
    cwd: REPOSITORY_ROOT,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  return result.status === 0;
}

async function main() {
  const actionlint = await resolveActionlint();
  const { shellcheck, zizmor } = resolveVenvTools();

  // Run both so one failure does not hide the other.
  const results = [
    run('actionlint', actionlint, [
      '-color',
      '-shellcheck',
      shellcheck,
      '-pyflakes=',
    ]),
    run('zizmor', zizmor, ['-q', '--offline', '--no-progress', '.github']),
  ];
  if (results.includes(false)) {
    console.error(
      '[workflow-lint] Fix the findings in the workflow. An exception goes in .github/actionlint.yaml or .github/zizmor.yml with a reason, only when the finding is deliberate.',
    );
    process.exit(1);
  }
  console.log('[workflow-lint] actionlint and zizmor are clean.');
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
