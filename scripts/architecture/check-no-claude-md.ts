/**
 * Guardrail: the repository has no `CLAUDE.md`. `AGENTS.md` is the only
 * instruction file.
 *
 * Claude Code reads `AGENTS.md` directly when no `CLAUDE.md` exists in the
 * working directory or above it, so a second file would only shadow it. A
 * `CLAUDE.md` anywhere, including a nested copy under `apps/*` or `packages/*`
 * that a subdirectory walk (or `next dev` with `agentRules` on) can create or
 * rewrite, switches that direct read off. Package-local rules belong in
 * `.agents/memory/`, which `AGENTS.md` tells every agent to read.
 *
 *   bun run check:no-claude-md
 */

import path from 'node:path';
import { globSync } from 'glob';

const DEFAULT_IGNORE_GLOBS = [
  '**/coverage/**',
  '**/dist/**',
  '**/node_modules/**',
  '**/.next/**',
  '**/.turbo/**',
];

export type NoClaudeMdOptions = {
  ignoreGlobs?: string[];
  rootDir?: string;
};

/** Returns every `CLAUDE.md` in the repository, the root file included. */
export function findClaudeMd(options: NoClaudeMdOptions = {}): string[] {
  return globSync('**/CLAUDE.md', {
    cwd: options.rootDir ?? process.cwd(),
    ignore: options.ignoreGlobs ?? DEFAULT_IGNORE_GLOBS,
    nodir: true,
  })
    .map((file) => path.posix.normalize(file.replaceAll('\\', '/')))
    .sort((left, right) => left.localeCompare(right));
}

if (import.meta.main) {
  const found = findClaudeMd();

  if (found.length > 0) {
    console.error('CLAUDE.md files found:');
    for (const file of found) {
      console.error(
        `- ${file}: delete it. AGENTS.md is the only instruction file; put package rules in .agents/memory/.`,
      );
    }
    process.exit(1);
  }

  console.log('No CLAUDE.md guard passed.');
}
