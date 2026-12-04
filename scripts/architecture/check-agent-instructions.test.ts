import { describe, expect, it } from 'vitest';
import {
  ABLATION_MEDIANS,
  auditRepository,
  backtickRepoPaths,
  citationClosure,
  classifyInstructionFile,
  filesImportingUiSdkWebCss,
  findForbiddenSchemaFields,
  keptConditions,
  mentionedScripts,
  mismatchedSymlinks,
  PRUNE_RULE,
  repositoryRoot,
  trackedPrunedPaths,
} from './check-agent-instructions';

describe('agent instruction prune rule', () => {
  it('states the registered margin', () => {
    expect(PRUNE_RULE).toContain('median');
    expect(PRUNE_RULE).toContain('at least 2 points');
    expect(PRUNE_RULE).toContain('smaller set');
  });

  it('keeps a larger set only when it wins by the margin', () => {
    expect(keptConditions({ A: 19, B: 19, C: 20 })).toEqual(['C']);
    expect(keptConditions({ A: 19, B: 18, C: 17 })).toEqual(['C']);
    expect(keptConditions({ A: 15, B: 16, C: 14 })).toEqual(['B', 'C']);
    expect(keptConditions({ A: 18, B: 16, C: 16 })).toEqual(['A', 'B', 'C']);
  });

  it('matches the recorded result', () => {
    expect(keptConditions(ABLATION_MEDIANS)).toEqual(['C']);
  });

  it('finds a pruned path a tracked file brings back', () => {
    expect(
      trackedPrunedPaths([
        '.agents/memory/MEMORY.md',
        '.agents/skills/x/SKILL.md',
        '.claude/settings.json',
        'CLAUDE.md',
      ]),
    ).toEqual(['.agents/skills', 'CLAUDE.md']);
  });
});

describe('agent instruction extractors', () => {
  it('ignores a script an instruction forbids', () => {
    expect(
      mentionedScripts('bun run preflight\nNever `bun run build`\n`dev:debug`'),
    ).toEqual(['dev:debug', 'preflight']);
  });

  it('keeps real repo paths and drops globs and placeholders', () => {
    expect(
      backtickRepoPaths(
        '`scripts/dev/portless-env.ts` `packages/*` `apps/server/<app>/x.ts`',
      ),
    ).toEqual(['scripts/dev/portless-env.ts']);
  });

  it('flags a soft-delete column and ignores a comment', () => {
    expect(
      findForbiddenSchemaFields(
        'model User {\n  deletedAt DateTime?\n  // authProviderId String\n}\n',
      ),
    ).toEqual(['deletedAt']);
  });

  it('flags a ui-sdk stylesheet import and ignores a comment that forbids it', () => {
    expect(
      filesImportingUiSdkWebCss(
        new Map([
          ['apps/web/src/app.css', '@import "@ui-sdk/core/web.css";'],
          ['apps/web/src/main.ts', "import '@ui-sdk/core/web.css';"],
          [
            'apps/web/app/styles.css',
            '/* `@ui-sdk/core/web.css` is not imported */\n@layer ui-sdk;',
          ],
          [
            'scripts/architecture/check-agent-instructions.ts',
            "return code.includes('@ui-sdk/core/web.css');",
          ],
          ['AGENTS.md', 'Do not import `@ui-sdk/core/web.css`.'],
        ]),
      ),
    ).toEqual(['apps/web/src/app.css', 'apps/web/src/main.ts']);
  });

  it('compares symlink targets', () => {
    expect(
      mismatchedSymlinks(
        new Map([
          ['.claude/memory', '../.agents/memory'],
          ['.codex/memory', 'elsewhere'],
        ]),
      ),
    ).toEqual([
      '.codex/memory must be a symlink to ../.agents/memory (found elsewhere).',
    ]);
  });

  it('classifies instruction files by the role that loads them', () => {
    expect(classifyInstructionFile('AGENTS.md')).toBe('always-on');
    expect(classifyInstructionFile('.agents/memory/feedback_x.md')).toBe(
      'judgment',
    );
    expect(classifyInstructionFile('.agents/memory/spec-foo.md')).toBe(
      'decision-record',
    );
    expect(classifyInstructionFile('.agents/skills/ui-sdk/SKILL.md')).toBe(
      'skill',
    );
    expect(classifyInstructionFile('skills/foo/SKILL.md')).toBe(
      'product-prompt',
    );
    expect(classifyInstructionFile('docs/architecture/tracing.md')).toBe(
      'architecture',
    );
  });

  it('follows links from the seed and does not treat a tree root as a read', () => {
    const files = new Map([
      [
        'AGENTS.md',
        'see [memory](.agents/memory/MEMORY.md) and `.agents/skills/ui-sdk/` and `.agents/memory/`',
      ],
      ['.agents/memory/MEMORY.md', 'see [one](note.md)'],
      ['.agents/memory/note.md', 'body'],
      ['.agents/memory/orphan.md', 'nope'],
      ['.agents/skills/ui-sdk/SKILL.md', 'skill'],
      ['.agents/skills/other/SKILL.md', 'other'],
    ]);

    expect([...citationClosure(files, ['AGENTS.md'])].sort()).toEqual([
      '.agents/memory/MEMORY.md',
      '.agents/memory/note.md',
      '.agents/skills/ui-sdk/SKILL.md',
      'AGENTS.md',
    ]);
  });
});

describe('repository agent instructions', () => {
  it('holds on this repository', () => {
    const audit = auditRepository(repositoryRoot());

    expect(audit.violations).toEqual([]);
    expect(audit.alwaysOnBytes).toBeGreaterThan(0);
    expect(audit.inventory.length).toBeGreaterThan(0);
  });
});
