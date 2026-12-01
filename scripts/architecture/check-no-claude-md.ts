import { execFileSync } from 'node:child_process';

const CLAUDE_MD_PATH = /(^|\/)CLAUDE\.md$/iu;

/**
 * AGENTS.md says no CLAUDE.md may exist: Claude Code reads AGENTS.md directly
 * only while none does, so one stray file silently drops every rule (#11688).
 */
export function findClaudeMdFiles(trackedFiles: readonly string[]): string[] {
  return trackedFiles.filter(
    (file) =>
      !file.split('/').includes('node_modules') && CLAUDE_MD_PATH.test(file),
  );
}

function listTrackedFiles(): string[] {
  return execFileSync('git', ['ls-files', '-z'], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
    .split('\0')
    .filter(Boolean);
}

if (import.meta.main) {
  const found = findClaudeMdFiles(listTrackedFiles());

  if (found.length > 0) {
    console.error(
      'A CLAUDE.md must not exist; keep every rule in AGENTS.md (#11688):',
    );
    for (const file of found) {
      console.error(`- ${file}`);
    }
    process.exit(1);
  }

  console.log('No CLAUDE.md guard passed.');
}
