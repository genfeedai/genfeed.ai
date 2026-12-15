import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const SHA = /^[0-9a-f]{40}$/;
const MASTER = 'refs/remotes/origin/master';

// The exact change a commit makes, apart from where it lands. Line numbers and
// the enclosing-function hint move when a fix is applied to an older commit, as
// do the blob ids of a text file. Everything else counts: every changed and
// context line, whitespace, file modes, and the content of binary files.
// `git patch-id` is not used because it drops whitespace and binary content.
function fingerprint(diff) {
  const hash = createHash('sha256');
  const lines = diff.split('\n');
  for (const [position, line] of lines.entries()) {
    let kept = line;
    if (line.startsWith('@@ ')) kept = '@@';
    else if (
      line.startsWith('index ') &&
      lines[position + 1] !== 'GIT binary patch'
    )
      kept = `index ${line.split(' ')[2] ?? ''}`;
    hash.update(`${kept}\n`, 'latin1');
  }
  return hash.digest('hex');
}

// A deployable commit is on master, or is a hotfix: commits on top of a master
// commit that are each an unedited copy of a commit already merged to master.
// An edited or conflicted pick, a commit master never had, a merge and an empty
// commit are all refused, so no unreviewed line can reach production.
export function verifySourceCommit({
  sourceSha,
  releaseTag = '',
  cwd,
  execute = (args) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'latin1',
      timeout: 300_000,
      maxBuffer: 256 * 1024 * 1024,
    }),
}) {
  if (!SHA.test(sourceSha ?? '')) throw new Error('Invalid source SHA');
  const lines = (args) => execute(args).split('\n').filter(Boolean);
  const change = (commit) =>
    execute([
      'diff-tree',
      '-p',
      '--no-commit-id',
      '--binary',
      '--full-index',
      '--no-renames',
      '--no-ext-diff',
      '--no-textconv',
      '--diff-algorithm=myers',
      '--no-indent-heuristic',
      '--unified=3',
      commit,
    ]);

  execute([
    'fetch',
    '--quiet',
    '--no-tags',
    'origin',
    `+refs/heads/master:${MASTER}`,
  ]);
  execute(['fetch', '--quiet', '--no-tags', 'origin', sourceSha]);

  const extra = lines([
    'rev-list',
    '--reverse',
    '--topo-order',
    '--parents',
    sourceSha,
    `^${MASTER}`,
  ]);
  if (!extra.length) return { hotfix: false, picks: [] };
  if (releaseTag)
    throw new Error(
      `release ${releaseTag} must ship a commit on master; ${sourceSha} is not on master`,
    );

  const picks = extra.map((entry) => {
    const [commit, ...parents] = entry.split(' ');
    if (parents.length !== 1)
      throw new Error(
        `${commit} is a merge or a root commit; a hotfix holds only cherry-picks`,
      );
    const [path] = execute([
      'diff-tree',
      '-r',
      '--no-commit-id',
      '--name-only',
      '--no-renames',
      '-z',
      commit,
    ]).split('\0');
    if (!path) throw new Error(`${commit} changes nothing`);

    // Only a commit that touches the same file can be its original.
    const candidates = lines([
      '--literal-pathspecs',
      'rev-list',
      '--no-merges',
      '--full-history',
      MASTER,
      `^${sourceSha}`,
      '--',
      Buffer.from(path, 'latin1').toString('utf8'),
    ]);
    const wanted = fingerprint(change(commit));
    const original = candidates.find(
      (candidate) => fingerprint(change(candidate)) === wanted,
    );
    if (!original)
      throw new Error(
        `${commit} is not an exact copy of a commit on master. Merge the fix to master first, then cherry-pick it unedited. If the pick conflicts, pick the commits it depends on too, or deploy everything from master.`,
      );
    return { commit, original };
  });
  return { hotfix: true, picks };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const { values } = parseArgs({
      options: {
        'source-sha': { type: 'string' },
        'release-tag': { type: 'string' },
        cwd: { type: 'string' },
      },
    });
    const { hotfix, picks } = verifySourceCommit({
      sourceSha: values['source-sha'],
      releaseTag: values['release-tag'],
      cwd: values.cwd,
    });
    process.stdout.write(
      hotfix
        ? [
            `${values['source-sha']} is a hotfix holding only these commits from master:`,
            '',
            ...picks.map(
              ({ commit, original }) => `- ${commit} copies ${original}`,
            ),
            '',
          ].join('\n')
        : `${values['source-sha']} is on master.\n`,
    );
  } catch (error) {
    process.stderr.write(`Source commit check failed: ${error.message}\n`);
    process.exitCode = 1;
  }
}
