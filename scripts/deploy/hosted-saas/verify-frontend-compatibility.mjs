import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  imageRevisionResolver,
  servingImages,
} from './verify-serving-schema.mjs';

const SHA = /^[0-9a-f]{40}$/;

// What a frontend relies on the live server for: the API itself, the schema
// behind it, and the packages that define requests, responses and actions on
// both sides. Every file counts, not only the ones a frontend imports: no
// static check can tell which new endpoint a page calls. UI-only packages are
// left out because the server deploy cannot change what they do.
const SERVER_CONTRACT = [
  'apps/server',
  'packages/actions',
  'packages/contracts',
  'packages/integrations',
  'packages/libs',
  'packages/mcp-kit',
  'packages/pricing',
  'packages/prisma',
  'packages/serializers',
  'packages/storage',
  'packages/workflows',
  ':(exclude,glob)**/*.test.*',
  ':(exclude,glob)**/*.spec.*',
  ':(exclude,glob)**/__tests__/**',
  ':(exclude,glob)**/*.md',
];

// A frontend commit may ship alone only when it adds nothing to the server
// side that a live server image lacks. A file counts as missing when the
// commit changed it since it parted from the live server commit and the two
// still differ, so a fix already shipped to the server on its own passes.
export function verifyFrontendCompatibility({
  cluster,
  services,
  repository,
  sourceSha,
  cwd,
  execute = (command, args) =>
    execFileSync(command, args, {
      cwd,
      encoding: 'utf8',
      timeout: 120_000,
      maxBuffer: 16 * 1024 * 1024,
    }),
}) {
  if (
    !SHA.test(sourceSha ?? '') ||
    !cluster ||
    !repository ||
    !Array.isArray(services) ||
    !services.length
  )
    throw new Error('Invalid frontend compatibility inputs');
  const changedFiles = (from, to) =>
    execute('git', [
      'diff',
      '--name-only',
      '--no-renames',
      from,
      to,
      '--',
      ...SERVER_CONTRACT,
    ])
      .split('\n')
      .filter(Boolean);

  const revision = imageRevisionResolver(execute);
  const images = servingImages({ cluster, services, repository, execute });
  const live = [...new Set(images.map(revision))];
  if (!live.length) throw new Error('No live server image was found');
  for (const serving of live) {
    const base = execute('git', ['merge-base', serving, sourceSha]).trim();
    const differing = new Set(changedFiles(serving, sourceSha));
    const missing = changedFiles(base, sourceSha).filter((file) =>
      differing.has(file),
    );
    if (missing.length)
      throw new Error(
        [
          `the live server runs ${serving}, which lacks ${missing.length} server-side change(s) in ${sourceSha}:`,
          ...missing.slice(0, 50).map((file) => `  ${file}`),
          ...(missing.length > 50 ? [`  and ${missing.length - 50} more`] : []),
          'Deploy the server first, deploy everything, or ship a commit without these changes.',
        ].join('\n'),
      );
  }
  return { live };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const { values } = parseArgs({
      options: {
        cluster: { type: 'string' },
        services: { type: 'string' },
        repository: { type: 'string' },
        'source-sha': { type: 'string' },
        cwd: { type: 'string' },
      },
    });
    const { live } = verifyFrontendCompatibility({
      ...values,
      services: JSON.parse(values.services),
      sourceSha: values['source-sha'],
    });
    process.stdout.write(
      `The live server (${live.join(', ')}) has every server-side change in ${values['source-sha']}.\n`,
    );
  } catch (error) {
    process.stderr.write(
      `Frontend compatibility check failed: ${error.message}\n`,
    );
    process.exitCode = 1;
  }
}
