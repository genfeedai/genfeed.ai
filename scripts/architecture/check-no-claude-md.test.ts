import { describe, expect, it } from 'vitest';
import { findClaudeMdFiles } from './check-no-claude-md';

describe('no CLAUDE.md guard', () => {
  it('accepts a tree with only AGENTS.md', () => {
    expect(findClaudeMdFiles(['AGENTS.md', 'apps/web/AGENTS.md'])).toEqual([]);
  });

  it('flags a root or nested CLAUDE.md', () => {
    expect(
      findClaudeMdFiles(['CLAUDE.md', 'apps/web/claude.md', 'README.md']),
    ).toEqual(['CLAUDE.md', 'apps/web/claude.md']);
  });

  it('ignores a CLAUDE.md inside node_modules', () => {
    expect(findClaudeMdFiles(['node_modules/pkg/CLAUDE.md'])).toEqual([]);
  });
});
